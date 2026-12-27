import {
    Room,
    Client
} from "colyseus";

import {
    Scholar1v1State,
    Scholar1v1PlayerState
} from "./schema/Scholar1v1State.js";


// =========================================================
// JOIN OPTIONS
// =========================================================

type JoinOptions =
{
    mode?: string;
    arenaName?: string;

    difficulty?: string;
    battleMode?: string;
    operations?: number;

    playerName?: string;

    number?: number;
    helmet?: number;
    weapon?: number;
    shield?: number;
    companion?: number;
};


// =========================================================
// BATTLE QUESTION
// =========================================================

type BattleQuestion =
{
    question: string;
    answer: number;
};


// =========================================================
// LIVE ARENA SETTINGS UPDATE
// =========================================================

type ArenaSettingsMessage =
{
    arenaName?: string;
    battleMode?: string;
    difficulty?: string;
    operations?: number;
};


// =========================================================
// CLASS WARS PARTY
// =========================================================

type ClassWarsPartyMemberMessage =
{
    roleName?: string;
    number?: number;
    employmentCost?: number;
    isPlayer?: boolean;
    isLeader?: boolean;
};

type ClassWarsPartyMessage =
{
    sessionId?: string;
    members?: ClassWarsPartyMemberMessage[];
};


// =========================================================
// ONLINE CLASS WARS: server-owned round state (not Colyseus schema).
// Each selected member retains their original slot index even after moving platforms.
// Role definitions are matched between the two Unity clients for this prototype.
// =========================================================
type CwEffect = "damage" | "heal" | "buff" | "debuff" | "special";
type CwActionRule = { name: string; effect: CwEffect; cost: number; amount: number };
type CwRoleRule = {
    name: string; basic: CwActionRule; super: CwActionRule;
    blockCost: number; blockAmount: number; leadership: string; leadershipAmount: number;
};
type CwPlayer = {
    sessionId: string; roles: string[]; hp: number[]; power: number;
    acted: boolean[]; buffs: number[]; debuffs: number[]; answerSequence: number;
};
type CwOrder = { sessionId: string; actorSlot: number; targetSlot: number; useSuper: boolean };
type CwAttack = { id: number; defender: CwPlayer; targetSlot: number; expires: number; blocked: number; usedBlock: boolean };
type CwPhase = "loading" | "countdown" | "charge" | "choose" | "resolve" | "finished" | "error";

class OnlineClassWarsRoundEngine
{
    private readonly players: CwPlayer[];
    private readonly submittedRules = new Map<string, Map<string, CwRoleRule>>();
    private rules = new Map<string, CwRoleRule>();
    private phase: CwPhase = "loading";
    private round = 0;
    private deadline = 0;
    private timer?: ReturnType<typeof setTimeout>;
    private timerDue = 0;
    private timerCallback?: () => void;
    private pausedAt: number | undefined;
    private timerRemaining = 0;
    private turnOrder: string[] = [];
    private turnIndex = 0;
    private activeTurnSessionId = "";
    private lastRoundFirstId = "";
    private attackId = 0;
    private activeAttack?: CwAttack;
    private winnerSessionId = "";
    private statusText = "";
    private readonly maxHP = 20;
    private readonly countdownMs = 3750;
    private readonly chargeMs = 30000;
    private roundQuestions: BattleQuestion[] = [];
    private readonly defaultBlockMs = 1000;
    // Allow network delivery time without shortening the visible Unity block window.
    private readonly blockNetworkGraceMs = 500;
    private readonly blockWindows = new Map<string, number>();
    private readonly betweenActionsMs = 750;

    constructor(
        parties: Array<{sessionId: string; roles: string[]}>,
        private readonly emit: (type: string, message: object) => void,
        private readonly onFinished: (canRematch: boolean) => void,
        private readonly makeRoundQuestions: () => BattleQuestion[],
        private readonly battleId: number
    )
    {
        this.players = parties.map(p => ({
            sessionId: p.sessionId,
            roles: p.roles.map(role => role.trim().toLowerCase()),
            hp: [this.maxHP, this.maxHP, this.maxHP],
            power: 0,
            acted: [false, false, false],
            buffs: [0, 0, 0],
            debuffs: [0, 0, 0],
            answerSequence: 0
        }));
        // Never run indefinitely if one scene fails to load.
        this.deadline = Date.now() + 45000;
        this.schedule(45000, () => this.fail("Both battle screens did not load."));
    }

    private player(id: string): CwPlayer | undefined
    {
        return this.players.find(p => p.sessionId === id);
    }

    private opponent(id: string): CwPlayer | undefined
    {
        return this.players.find(p => p.sessionId !== id);
    }

    private isSlot(slot: unknown): slot is number
    {
        return typeof slot === "number" && Number.isInteger(slot) && slot >= 0 && slot < 3;
    }

    private number(value: unknown, max = 100): number | undefined
    {
        return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max
            ? value : undefined;
    }

    private action(raw: any): CwActionRule | undefined
    {
        if (!raw || typeof raw.name !== "string" || typeof raw.effect !== "string") return;
        const effect = raw.effect.toLowerCase() as CwEffect;
        if (!["damage", "heal", "buff", "debuff", "special"].includes(effect)) return;
        const cost = this.number(raw.cost);
        const amount = this.number(raw.amount);
        if (cost === undefined || amount === undefined) return;
        return { name: raw.name.slice(0, 80), effect, cost, amount };
    }

    private readRules(raw: any): Map<string, CwRoleRule> | undefined
    {
        if (!Array.isArray(raw) || raw.length < 1 || raw.length > 30) return;
        const result = new Map<string, CwRoleRule>();
        for (const entry of raw)
        {
            if (!entry || typeof entry.name !== "string" ||
                typeof entry.leadership !== "string") return;
            const name = entry.name.trim().toLowerCase();
            const basic = this.action(entry.basic);
            const superAction = this.action(entry.super);
            const blockCost = this.number(entry.blockCost);
            const blockAmount = this.number(entry.blockAmount);
            const leadershipAmount = this.number(entry.leadershipAmount);
            if (!name || result.has(name) || !basic || !superAction ||
                blockCost === undefined || blockAmount === undefined || leadershipAmount === undefined)
                return;
            result.set(name, { name, basic, super: superAction, blockCost, blockAmount,
                leadership: entry.leadership.toLowerCase(), leadershipAmount });
        }
        return result;
    }

    sceneReady(id: string, message: any)
    {
        if (!this.player(id) || message?.battleId !== this.battleId || this.phase !== "loading") return;
        const rules = this.readRules(message?.roles);
        if (!rules) { this.fail("Invalid Class Wars role definitions."); return; }

        for (const p of this.players)
            for (const role of p.roles)
                if (!rules.has(role)) { this.fail("A selected role is missing from the battle definitions."); return; }

        this.submittedRules.set(id, rules);
        const requestedBlockMs = this.number(message?.blockWindowMs, 10000);
        this.blockWindows.set(id, Math.max(1000, requestedBlockMs ?? this.defaultBlockMs));
        if (this.submittedRules.size !== 2) return;
        const first = this.submittedRules.get(this.players[0].sessionId)!;
        const second = this.submittedRules.get(this.players[1].sessionId)!;
        // Do not allow two builds with differing role values to play the same match.
        for (const p of this.players)
            for (const role of p.roles)
                if (JSON.stringify(first.get(role)) !== JSON.stringify(second.get(role)))
                { this.fail("Class Wars role values differ between players."); return; }

        this.rules = first;
        this.beginRound();
    }

    private snapshot(ackSessionId = "", ackRequestId = 0, ackAccepted = false,
        includeQuestions = false)
    {
        this.emit("classWarsRoundState", {
            battleId: this.battleId, phase: this.phase, round: this.round,
            remainingMs: Math.max(0, this.deadline - this.now()),
            blockUsed: this.activeAttack?.usedBlock ?? false,
            blockRemainingMs: this.activeAttack
                ? Math.max(0, this.activeAttack.expires - this.now() - this.blockNetworkGraceMs)
                : 0,
            players: this.players.map(p => ({
                sessionId: p.sessionId, hp: [...p.hp], power: p.power,
                acted: [...p.acted], buffs: [...p.buffs], debuffs: [...p.debuffs]
            })),
            questions: includeQuestions ? this.roundQuestions : [],
            activeTurnSessionId: this.activeTurnSessionId,
            activeAttackId: this.activeAttack?.id ?? 0,
            maxHP: this.maxHP, winnerSessionId: this.winnerSessionId, statusText: this.statusText,
            ackSessionId, ackRequestId, ackAccepted
        });
    }

    private now(): number { return this.pausedAt ?? Date.now(); }

    private schedule(ms: number, callback: () => void)
    {
        if (this.timer !== undefined) clearTimeout(this.timer);
        this.timer = undefined;
        this.timerCallback = callback;
        this.timerRemaining = Math.max(0, ms);
        if (this.pausedAt !== undefined) return;
        this.timerDue = Date.now() + this.timerRemaining;
        this.timer = setTimeout(() => {
            this.timer = undefined;
            this.timerCallback = undefined;
            callback();
        }, this.timerRemaining);
    }

    // Preserve both the phase deadline and the exact pending action callback.
    setPaused(paused: boolean)
    {
        if (paused && this.pausedAt === undefined)
        {
            this.pausedAt = Date.now();
            if (this.timer !== undefined)
            {
                this.timerRemaining = Math.max(0, this.timerDue - this.pausedAt);
                clearTimeout(this.timer);
                this.timer = undefined;
            }
        }
        else if (!paused && this.pausedAt !== undefined)
        {
            const elapsed = Date.now() - this.pausedAt;
            this.pausedAt = undefined;
            this.deadline += elapsed;
            if (this.activeAttack) this.activeAttack.expires += elapsed;
            if (this.timerCallback) this.schedule(this.timerRemaining, this.timerCallback);
        }
    }

    publishPauseSnapshot() { this.snapshot(); }

    private setPhase(phase: CwPhase, duration: number,
        ackSessionId = "", ackRequestId = 0, ackAccepted = false)
    {
        this.phase = phase;
        this.deadline = this.now() + duration;
        this.snapshot(ackSessionId, ackRequestId, ackAccepted, phase === "charge");
    }

    private beginRound()
    {
        this.round++;
        this.roundQuestions = this.makeRoundQuestions();
        if (this.roundQuestions.length === 0)
        {
            this.fail("Could not generate shared Class Wars questions.");
            return;
        }
        this.turnOrder = [];
        this.turnIndex = 0;
        this.activeTurnSessionId = "";
        this.activeAttack = undefined;
        for (const p of this.players)
        {
            p.power = 0; p.acted.fill(false);
            p.buffs.fill(0); p.debuffs.fill(0); p.answerSequence = 0;
        }
        this.setPhase("countdown", this.countdownMs);
        this.schedule(this.countdownMs, () => {
            this.setPhase("charge", this.chargeMs);
            this.schedule(this.chargeMs, () => this.beginChoose());
        });
    }

    correct(id: string, message: any)
    {
        const p = this.player(id);
        if (!p || message?.battleId !== this.battleId) return;
        const accepted = this.pausedAt === undefined && this.phase === "charge" &&
            Date.now() < this.deadline && message?.round === this.round &&
            message?.sequence === p.answerSequence + 1 &&
            p.answerSequence < this.roundQuestions.length &&
            message?.answer === this.roundQuestions[p.answerSequence].answer;
        if (accepted)
        {
            p.answerSequence++;
            p.power++;
            this.snapshot();
        }
        // Even a correct answer caught by a pause is acknowledged as rejected;
        // the client must not advance to a different question.
        this.emit("battleAnswerResult", {
            battleId: this.battleId, sessionId: id, round: this.round,
            sequence: message?.sequence ?? 0, accepted, completed: p.answerSequence
        });
    }

    private leadership(p: CwPlayer, kind: string): number
    {
        const role = this.rules.get(p.roles[0]);
        return role?.leadership === kind ? role.leadershipAmount : 0;
    }

    private beginChoose()
    {
        for (const p of this.players) p.power += this.leadership(p, "chargebonus");
        // Compare charge after the existing leadership bonus. On a tie,
        // rotate the starting side instead of always prioritizing the host.
        const [a, b] = this.players;
        const first = a.power > b.power ? a : b.power > a.power ? b
            : this.lastRoundFirstId === a.sessionId ? b : a;
        const second = first === a ? b : a;
        this.lastRoundFirstId = first.sessionId;
        this.turnOrder = [first.sessionId, second.sessionId];
        this.turnIndex = 0;
        this.advanceTeamTurn();
    }

    // A targeted buff benefits only a teammate's Super/Special. Both
    // availability and action validation must use the same rule as Unity.
    private canBuffTarget(p: CwPlayer, actorSlot: number,
        targetSlot: number, buffCost: number): boolean
    {
        if (actorSlot === targetSlot || p.hp[targetSlot] <= 0 ||
            p.acted[targetSlot]) return false;

        const special = this.ruleFor(p, targetSlot, true);
        if (p.power - buffCost < special.cost) return false;

        if (this.inferno(special) || special.effect === "damage" ||
            special.effect === "debuff")
            return this.opponent(p.sessionId)?.hp.some(hp => hp > 0) ?? false;

        if (special.effect === "heal")
            return p.hp.some(hp => hp > 0 && hp < this.maxHP);

        return false;
    }

    private hasAvailableAction(p: CwPlayer): boolean
    {
        const enemy = this.opponent(p.sessionId);
        if (!enemy) return false;

        for (let slot = 0; slot < 3; slot++)
        {
            if (p.hp[slot] <= 0 || p.acted[slot]) continue;

            for (const useSuper of [false, true])
            {
                const rule = this.ruleFor(p, slot, useSuper);
                if (p.power < rule.cost) continue;

                if (this.inferno(rule) || rule.effect === "damage" || rule.effect === "debuff")
                {
                    if (enemy.hp.some(hp => hp > 0)) return true;
                }
                else if (rule.effect === "heal")
                {
                    if (p.hp.some(hp => hp > 0 && hp < this.maxHP)) return true;
                }
                else if (rule.effect === "buff")
                {
                    if (p.hp.some((_hp, i) => this.canBuffTarget(p, slot, i, rule.cost))) return true;
                }
            }
        }

        return false;
    }

    // A team keeps control while any living unspent classmate has a legal
    // action. Each action resolves before the next choice, including blocks.
    // The other team then gets its full turn, with updated HP and power.
    private advanceTeamTurn()
    {
        if (this.checkWinner()) return;
        while (this.turnIndex < this.turnOrder.length)
        {
            const p = this.player(this.turnOrder[this.turnIndex]);
            if (p && this.hasAvailableAction(p))
            {
                this.activeTurnSessionId = p.sessionId;
                this.setPhase("choose", 0);
                return;
            }
            this.turnIndex++;
        }

        this.activeTurnSessionId = "";
        this.setPhase("resolve", 0);
        this.schedule(this.betweenActionsMs, () => this.beginRound());
    }

    private ruleFor(p: CwPlayer, slot: number, useSuper: boolean): CwActionRule
    {
        const role = this.rules.get(p.roles[slot])!;
        return useSuper ? role.super : role.basic;
    }

    private inferno(rule: CwActionRule): boolean
    {
        return rule.name.toLowerCase() === "inferno";
    }

    choose(id: string, message: any)
    {
        const p = this.player(id);
        const opponent = this.opponent(id);
        const requestId = this.number(message?.requestId, 2147483647) ?? 0;
        const reject = () => this.snapshot(id, requestId, false);
        if (!p || !opponent || message?.battleId !== this.battleId) return;
        if (this.pausedAt !== undefined || this.phase !== "choose" || this.activeTurnSessionId !== id ||
            message?.round !== this.round || !this.isSlot(message?.actorSlot) ||
            typeof message?.useSuper !== "boolean") { reject(); return; }

        const actorSlot = message.actorSlot as number;
        const targetSlot = message.targetSlot;
        const rule = this.ruleFor(p, actorSlot, message.useSuper);

        if (p.hp[actorSlot] <= 0 || p.acted[actorSlot] || p.power < rule.cost)
        { reject(); return; }

        if (this.inferno(rule))
        {
            if (targetSlot !== -1) { reject(); return; }
        }
        else
        {
            if (!this.isSlot(targetSlot) || rule.effect === "special") { reject(); return; }
            const target = (rule.effect === "heal" || rule.effect === "buff") ? p : opponent;
            if (target.hp[targetSlot] <= 0 ||
                (rule.effect === "buff" && !this.canBuffTarget(p, actorSlot, targetSlot, rule.cost)) ||
                (rule.effect === "heal" && target.hp[targetSlot] >= this.maxHP))
            { reject(); return; }
        }

        // Spend only the chosen action, not all future actions. The defender
        // can use its remaining power for the upcoming block window.
        p.power -= rule.cost;
        p.acted[actorSlot] = true;
        const order = {sessionId: id, actorSlot, targetSlot, useSuper: message.useSuper};
        this.setPhase("resolve", 0, id, requestId, true);
        this.resolveOrder(order);
    }

    private resolveOrder(order: CwOrder)
    {
        if (this.phase !== "resolve") return;
        if (this.checkWinner()) return;
        const p = this.player(order.sessionId)!;
        const enemy = this.opponent(order.sessionId)!;
        const slot = order.actorSlot;
        if (p.hp[slot] <= 0) { this.advanceTeamTurn(); return; }
        const rule = this.ruleFor(p, slot, order.useSuper);
        const aoe = this.inferno(rule);
        const target = !aoe && (rule.effect === "heal" || rule.effect === "buff") ? p : enemy;
        if (!aoe && target.hp[order.targetSlot] <= 0) { this.advanceTeamTurn(); return; }

        let amount = rule.amount;
        // Both the Jester leadership bonus and targeted buff apply to Super/Special only.
        if (order.useSuper)
            amount += this.leadership(p, "abilitybonus") + p.buffs[slot];
        if (!aoe && rule.effect === "damage" && !order.useSuper)
            amount += this.leadership(p, "attackbonus");
        if (rule.effect === "heal") amount += this.leadership(p, "healingbonus");
        if (aoe || rule.effect === "damage") amount -= p.debuffs[slot];
        amount = Math.max(0, amount);

        const attackId = ++this.attackId;
        const defenderRole = !aoe && rule.effect === "damage"
            ? this.rules.get(target.roles[order.targetSlot]) : undefined;
        const canBlock = !!defenderRole && amount > 0 &&
            defenderRole.blockCost > 0 && target.power >= defenderRole.blockCost;
        const blockMs = canBlock
            ? this.blockWindows.get(target.sessionId) ?? this.defaultBlockMs : 0;
        const blockServerMs = canBlock ? blockMs + this.blockNetworkGraceMs : 0;
        if (canBlock)
            this.activeAttack = {id: attackId, defender: target,
                targetSlot: order.targetSlot, expires: Date.now() + blockServerMs,
                blocked: 0, usedBlock: false};

        this.emit("classWarsRoundAction", {
            battleId: this.battleId, round: this.round, attackId, actorSessionId: p.sessionId, actorSlot: slot,
            targetSessionId: target.sessionId, targetSlot: order.targetSlot,
            effect: aoe ? "damage" : rule.effect, actionName: rule.name,
            amount, blockMs, allTargets: aoe
        });

        const apply = () => {
            if (this.phase !== "resolve") return;
            if (aoe)
            {
                for (let i = 0; i < 3; i++)
                    if (enemy.hp[i] > 0) enemy.hp[i] = Math.max(0, enemy.hp[i] - amount);
            }
            else
            {
                const i = order.targetSlot;
                if (rule.effect === "damage") target.hp[i] = Math.max(0,
                    target.hp[i] - Math.max(0, amount - (this.activeAttack?.blocked ?? 0)));
                else if (rule.effect === "heal") target.hp[i] = Math.min(this.maxHP, target.hp[i] + amount);
                else if (rule.effect === "buff") target.buffs[i] = amount;
                else if (rule.effect === "debuff") target.debuffs[i] += amount;
            }
            this.activeAttack = undefined;
            this.snapshot();
            if (!this.checkWinner()) this.schedule(this.betweenActionsMs, () => this.advanceTeamTurn());
        };
        if (canBlock) this.schedule(blockServerMs, apply);
        else
        {
            // Give both clients a short opportunity to show the action/target
            // before healing, buffing or unblocked damage updates the HP.
            this.schedule(this.betweenActionsMs, apply);
        }
    }

    block(id: string, message: any)
    {
        const a = this.activeAttack;
        if (this.pausedAt !== undefined || message?.battleId !== this.battleId ||
            this.phase !== "resolve" || !a || a.defender.sessionId !== id ||
            message?.round !== this.round || message?.attackId !== a.id ||
            Date.now() >= a.expires || a.usedBlock) return;

        const rule = this.rules.get(a.defender.roles[a.targetSlot])!;
        if (rule.blockCost <= 0 || a.defender.power < rule.blockCost) return;
        a.defender.power -= rule.blockCost;
        a.blocked = rule.blockAmount + this.leadership(a.defender, "blockbonus");
        a.usedBlock = true;
        this.snapshot();
    }

    private checkWinner(): boolean
    {
        const loser = this.players.find(p => p.hp.every(hp => hp === 0));
        if (!loser) return false;
        this.finish(this.opponent(loser.sessionId)?.sessionId ?? "", "");
        return true;
    }

    private finish(winner: string, message: string)
    {
        this.dispose();
        this.activeTurnSessionId = "";
        this.winnerSessionId = winner;
        this.statusText = message;
        this.setPhase("finished", 0);
        this.onFinished(true);
    }

    private fail(message: string)
    {
        this.dispose();
        this.activeTurnSessionId = "";
        this.statusText = message;
        this.setPhase("error", 0);
        this.onFinished(false);
    }

    playerLeft(id: string)
    {
        if (this.phase === "finished" || this.phase === "error" || !this.player(id)) return;
        this.finish(this.opponent(id)?.sessionId ?? "", "Opponent disconnected.");
    }

    dispose()
    {
        if (this.timer !== undefined) clearTimeout(this.timer);
        this.timer = undefined;
        this.timerCallback = undefined;
        this.pausedAt = undefined;
        this.activeAttack = undefined;
    }
}


// =========================================================
// SCHOLAR 1V1 ROOM
// =========================================================

export class Scholar1v1Room extends Room
{
    maxClients = 2;

    state = new Scholar1v1State();


    // =========================================================
    // QUESTION SETTINGS
    // =========================================================

    private readonly totalQuestions =
        20;


    private battleQuestions:
        BattleQuestion[] =
            [];


    private battleStarted =
        false;


    // Players who have submitted a valid Class Wars party.
    // This is intentionally room-runtime data rather than schema data:
    // the Unity clients receive the parties through classWarsParty messages.
    private classWarsPartySessions =
        new Set<string>();

    private classWarsPartyRoles = new Map<string, string[]>();
    private onlineClassWars?: OnlineClassWarsRoundEngine;
    private battleId = 0;
    private pausedBy = "";
    private pauseRevision = 0;

    // Rematch votes are room-local, generation-scoped, and never part of the
    // Colyseus schema. One vote per connected session; no unilateral rematch.
    private readonly rematchReady = new Set<string>();
    private rematchAllowed = false;
    private opponentDeparted = false;
    private rematchRevision = 0;

    private broadcastRematchState()
    {
        this.broadcast("battleRematchState", {
            battleId: this.battleId,
            revision: ++this.rematchRevision,
            finished: this.state.status === "finished",
            canRematch: this.rematchAllowed && !this.opponentDeparted &&
                this.state.players.size === 2,
            opponentLeft: this.opponentDeparted,
            readySessionIds: Array.from(this.rematchReady)
        });
    }

    private resetRematchState()
    {
        this.rematchReady.clear();
        this.rematchAllowed = false;
        this.opponentDeparted = false;
    }

    private markBattleFinished(canRematch: boolean)
    {
        this.state.status = "finished";
        this.rematchReady.clear();
        this.rematchAllowed = canRematch && !this.opponentDeparted &&
            this.state.players.size === 2;
        this.broadcastRematchState();
        // A completed match cannot remain paused.
        if (this.pausedBy)
        {
            this.pausedBy = "";
            this.broadcastPause(this.opponentDeparted);
        }
    }

    private broadcastPause(opponentLeft = false)
    {
        this.broadcast("battlePauseState", {
            battleId: this.battleId, revision: ++this.pauseRevision,
            paused: !!this.pausedBy, pausedBy: this.pausedBy, opponentLeft
        });
    }

    private handleBattleControl(client: Client, message: any)
    {
        if (!this.battleStarted || this.state.players.size !== 2 ||
            !this.state.players.has(client.sessionId) || message?.battleId !== this.battleId)
            return;
        if (message.command === "playAgain")
        {
            if (this.state.status !== "finished" || !this.rematchAllowed ||
                this.opponentDeparted) return;

            this.rematchReady.add(client.sessionId);
            this.broadcastRematchState();
            if (Array.from(this.state.players.keys()).every(id => this.rematchReady.has(id)))
            {
                if (!this.restartBattle())
                {
                    // Keep this completed match available for a new attempt.
                    this.rematchReady.clear();
                    this.broadcastRematchState();
                }
            }
            return;
        }

        // Pause/restart are active-match actions, never rematch shortcuts.
        if (this.state.status === "finished" || this.opponentDeparted) return;
        if (message.command === "pause")
        {
            if (!this.pausedBy)
            {
                this.pausedBy = client.sessionId;
                this.onlineClassWars?.setPaused(true);
            }
            this.broadcastPause();
            this.onlineClassWars?.publishPauseSnapshot();
        }
        else if (message.command === "resume" && this.pausedBy)
        {
            this.pausedBy = "";
            this.onlineClassWars?.setPaused(false);
            this.broadcastPause();
            this.onlineClassWars?.publishPauseSnapshot();
        }
        else if (message.command === "restart" && this.pausedBy)
        {
            this.restartBattle();
        }
    }

    private createClassWarsEngine(): boolean
    {
        const parties: Array<{sessionId: string; roles: string[]}> = [];
        this.state.players.forEach((_player, sessionId) => {
            const roles = this.classWarsPartyRoles.get(sessionId);
            if (roles?.length === 3) parties.push({sessionId, roles});
        });
        if (parties.length !== 2) return false;
        this.onlineClassWars = new OnlineClassWarsRoundEngine(
            parties,
            (type, message) => this.broadcast(type, message),
            canRematch => this.markBattleFinished(canRematch),
            () => this.generateClassWarsRoundQuestions(),
            this.battleId
        );
        return true;
    }

    private restartBattle(): boolean
    {
        // Validate before changing the generation, so a failed restart cannot
        // leave the two clients with different battle IDs.
        if (this.state.players.size !== 2 || this.opponentDeparted) return false;
        if (this.state.battleMode === "classwars" &&
            !Array.from(this.state.players.keys()).every(
                id => this.classWarsPartyRoles.get(id)?.length === 3)) return false;
        const questions = this.generateQuestionList();
        if (questions.length !== this.totalQuestions) return false;
        this.onlineClassWars?.dispose();
        this.onlineClassWars = undefined;
        this.battleQuestions = questions;
        this.battleId++;
        this.pausedBy = "";
        this.resetRematchState();
        this.state.status = "starting";
        this.state.players.forEach(player => {
            player.hp = 20;
            player.questionsCompleted = 0;
        });
        if (this.state.battleMode === "classwars" && !this.createClassWarsEngine())
        {
            // Parties were validated synchronously above.
            this.markBattleFinished(false);
            return false;
        }
        this.broadcast("restartBattle", {
            battleId: this.battleId, totalQuestions: this.totalQuestions,
            battleMode: this.state.battleMode, difficulty: this.state.difficulty,
            operations: this.state.operations, questions: this.battleQuestions
        });
        this.broadcastPause();
        this.broadcastRematchState();
        return true;
    }


    // =========================================================
    // OPERATION FLAGS
    // =========================================================

    // These must match the operation bitmask
    // already being sent by HostArenaManager.
    //
    // Addition       = 1
    // Subtraction    = 2
    // Multiplication = 4
    // Division       = 8
    //
    // All            = 15

    private readonly ADDITION =
        1;

    private readonly SUBTRACTION =
        2;

    private readonly MULTIPLICATION =
        4;

    private readonly DIVISION =
        8;


    // =========================================================
    // CREATE ROOM
    // =========================================================

    onCreate(options: JoinOptions)
    {
        this.state.status =
            "waiting";


        this.state.arenaName =
            options.arenaName ?? "";

        this.state.battleMode =
            options.battleMode ?? "lone";

        this.state.difficulty =
            (
                options.difficulty ??
                "easy"
            ).toLowerCase();


        this.state.operations =
            options.operations ?? 15;


        // -----------------------------------------------------
        // READY MESSAGE
        // -----------------------------------------------------

        this.onMessage(
            "setReady",
            (
                client: Client,
                ready: boolean
            ) =>
            {
                const player =
                    this.state.players.get(
                        client.sessionId
                    );


                if (!player)
                    return;


                if (
                    ready &&
                    this.state.battleMode === "classwars" &&
                    !this.classWarsPartySessions.has(
                        client.sessionId
                    )
                )
                {
                    console.warn(
                        `${player.name} tried to ready for Class Wars ` +
                        "before submitting a three-member party."
                    );

                    player.ready =
                        false;

                    return;
                }


                player.ready =
                    ready;


                console.log(
                    `${player.name} ready = ${ready}`
                );


                this.checkReadyState();
            }
        );


        // -----------------------------------------------------
        // UPDATE ARENA SETTINGS
        // -----------------------------------------------------
        //
        // Only the host may change an already-created arena.
        // This updates the existing room instead of making the host
        // leave/recreate it, so a joined opponent stays connected.

        this.onMessage(
            "updateArenaSettings",
            (
                client: Client,
                message: ArenaSettingsMessage
            ) =>
            {
                if (
                    client.sessionId !==
                    this.state.hostSessionId
                )
                {
                    console.warn(
                        "Non-host tried to update arena settings:",
                        client.sessionId
                    );

                    return;
                }


                if (this.battleStarted)
                {
                    console.warn(
                        "Arena settings cannot be changed after battle start."
                    );

                    return;
                }


                const nextArenaName =
                    (
                        message?.arenaName ??
                        this.state.arenaName
                    ).trim();


                const requestedMode =
                    (
                        message?.battleMode ??
                        this.state.battleMode
                    ).toLowerCase();


                const nextBattleMode =
                    requestedMode === "classwars"
                        ? "classwars"
                        : "lone";


                const requestedDifficulty =
                    (
                        message?.difficulty ??
                        this.state.difficulty
                    ).toLowerCase();


                const nextDifficulty =
                    requestedDifficulty === "hard"
                        ? "hard"
                        : requestedDifficulty === "medium"
                            ? "medium"
                            : "easy";


                const requestedOperations =
                    message?.operations ??
                    this.state.operations;


                const nextOperations =
                    requestedOperations > 0
                        ? requestedOperations
                        : 15;


                this.state.arenaName =
                    nextArenaName;

                this.state.battleMode =
                    nextBattleMode;

                this.state.difficulty =
                    nextDifficulty;

                this.state.operations =
                    nextOperations;


                // Changing the arena invalidates any previous ready/team state.
                this.classWarsPartySessions.clear();
                this.classWarsPartyRoles.clear();

                this.state.players.forEach(
                    (player) =>
                    {
                        player.ready = false;
                    }
                );


                this.state.status =
                    this.state.players.size >= 2
                        ? "ready"
                        : "waiting";


                const settings =
                {
                    arenaName:
                        this.state.arenaName,

                    battleMode:
                        this.state.battleMode,

                    difficulty:
                        this.state.difficulty,

                    operations:
                        this.state.operations
                };


                this.broadcast(
                    "arenaSettings",
                    settings
                );


                console.log(
                    "Arena settings updated without leaving room.",
                    settings
                );
            }
        );


        // -----------------------------------------------------
        // CLASS WARS PARTY
        // -----------------------------------------------------

        this.onMessage(
            "setClassWarsParty",
            (
                client: Client,
                message: ClassWarsPartyMessage
            ) =>
            {
                const player =
                    this.state.players.get(
                        client.sessionId
                    );


                if (!player || this.battleStarted)
                    return;


                if (
                    this.state.battleMode !==
                    "classwars"
                )
                {
                    console.warn(
                        "Class Wars party ignored because arena is not Class Wars."
                    );

                    return;
                }


                const incomingMembers =
                    Array.isArray(message?.members)
                        ? message.members
                        : [];


                // Class Wars requires exactly:
                // Leader + Support 1 + Support 2.
                if (incomingMembers.length !== 3)
                {
                    console.warn(
                        `${player.name} sent an invalid Class Wars party size: ` +
                        incomingMembers.length
                    );

                    return;
                }


                const members = incomingMembers.map((member, index) => {
                    if (!member) return null;
                    const isPlayer = member.isPlayer === true;
                    // The custom player option is still a Warrior in Class Wars,
                    // even when its UI option has a different/blank role label.
                    const roleName = isPlayer ? "Warrior"
                        : typeof member.roleName === "string" ? member.roleName.trim() : "";
                    const rawNumber = Number.isInteger(member.number) ? member.number!
                        : isPlayer ? player.number : -1;
                    if (!roleName || rawNumber < 0 || rawNumber > 9) return null;
                    return {
                        roleName,
                        number: rawNumber,
                        employmentCost: Number.isFinite(member.employmentCost)
                            ? Math.max(0, Math.floor(member.employmentCost!)) : 0,
                        isPlayer,
                        isLeader: index === 0
                    };
                }).filter((member): member is NonNullable<typeof member> => member !== null);

                if (members.length !== 3 || members.filter(member => member.isPlayer).length > 1)
                {
                    console.warn(`${player.name} sent invalid Class Wars member data.`);
                    return;
                }

                this.classWarsPartySessions.add(
                    client.sessionId
                );
                this.classWarsPartyRoles.set(
                    client.sessionId,
                    members.map(member => member.roleName)
                );


                // Echo to BOTH clients. The Unity network manager uses
                // sessionId to decide whether this is the local or opponent party.
                this.broadcast(
                    "classWarsParty",
                    {
                        sessionId:
                            client.sessionId,

                        members:
                            members
                    }
                );


                console.log(
                    `${player.name} submitted Class Wars party.`,
                    members
                );
            }
        );


        // -----------------------------------------------------
        // ONLINE CLASS WARS ROUND MESSAGES
        // -----------------------------------------------------
        this.onMessage("battleControl", (client: Client, message: any) =>
            this.handleBattleControl(client, message));
        this.onMessage("classWarsSceneReady", (client: Client, message: any) => {
            this.onlineClassWars?.sceneReady(client.sessionId, message);
        });
        this.onMessage("classWarsCorrect", (client: Client, message: any) => {
            this.onlineClassWars?.correct(client.sessionId, message);
        });
        this.onMessage("classWarsAction", (client: Client, message: any) => {
            this.onlineClassWars?.choose(client.sessionId, message);
        });
        this.onMessage("classWarsBlock", (client: Client, message: any) => {
            this.onlineClassWars?.block(client.sessionId, message);
        });

        // -----------------------------------------------------
        // CORRECT ANSWER MESSAGE
        // -----------------------------------------------------

        this.onMessage(
            "correctAnswer",
            (client: Client, message: any) =>
            {
                this.handleCorrectAnswer(client, message);
            }
        );


        console.log(
            "Scholar 1v1 room created.",
            {
                mode:
                    options.mode,

                arenaName:
                    this.state.arenaName,

                difficulty:
                    this.state.difficulty,

                operations:
                    this.state.operations
            }
        );
    }


    // =========================================================
    // PLAYER JOINS
    // =========================================================

    onJoin(
        client: Client,
        options: JoinOptions
    )
    {
        const player =
            new Scholar1v1PlayerState();


        player.id =
            client.sessionId;


        player.name =
            options.playerName ??
            "Scholar";


        player.connected =
            true;


        player.ready =
            false;


        player.number =
            options.number ?? 0;


        player.helmet =
            options.helmet ?? 0;


        player.weapon =
            options.weapon ?? 0;


        player.shield =
            options.shield ?? 0;


        player.companion =
            options.companion ?? 0;


        this.state.players.set(
            client.sessionId,
            player
        );


        // -----------------------------------------------------
        // FIRST PLAYER IS HOST
        // -----------------------------------------------------

        if (
            this.state.hostSessionId === "" ||
            this.state.players.size === 1
        )
        {
            this.state.hostSessionId =
                client.sessionId;
        }


        console.log(
            "Scholar joined:",
            player.name,
            client.sessionId
        );


        // -----------------------------------------------------
        // WAITING FOR READY
        // -----------------------------------------------------

        // A replacement connection must not reopen a completed match.
        if (this.battleStarted) return;

        if (
            this.state.players.size >= 2
        )
        {
            this.state.status =
                "ready";
        }
        else
        {
            this.state.status =
                "waiting";
        }
    }


    // =========================================================
    // CHECK READY
    // =========================================================

    private checkReadyState()
    {
        if (
            this.state.players.size < 2
        )
        {
            return;
        }


        // Prevent the battle from being started
        // more than once.
        if (this.battleStarted)
        {
            return;
        }


        let allReady =
            true;


        this.state.players.forEach(
            (player) =>
            {
                if (!player.ready)
                {
                    allReady =
                        false;
                }
            }
        );


        if (!allReady)
        {
            this.state.status =
                "ready";

            return;
        }


        this.state.status =
            "starting";


        console.log(
            "Both Scholar Showdown players ready."
        );


        // -----------------------------------------------------
        // GENERATE THE SHARED QUESTION LIST
        // -----------------------------------------------------

        this.battleQuestions =
            this.generateQuestionList();


        if (
            this.battleQuestions.length !==
            this.totalQuestions
        )
        {
            console.error(
                "Scholar battle could not generate " +
                this.totalQuestions +
                " questions."
            );

            return;
        }


        // -----------------------------------------------------
        // RESET BATTLE HEALTH / PROGRESS
        // -----------------------------------------------------

        this.state.players.forEach(
            (player) =>
            {
                player.hp = 20;
                player.questionsCompleted = 0;
            }
        );


        this.battleStarted =
            true;

        this.battleId++;
        this.pausedBy = "";
        this.resetRematchState();
        if (this.state.battleMode === "classwars" && !this.createClassWarsEngine())
        {
            this.battleStarted = false;
            this.state.status = "ready";
            console.error("Cannot start Class Wars without both submitted parties.");
            return;
        }

        // -----------------------------------------------------
        // LOG QUESTION LIST ON SERVER
        // -----------------------------------------------------

        console.log(
            "Scholar battle question list generated.",
            {
                difficulty:
                    this.state.difficulty,

                operations:
                    this.state.operations,

                questionCount:
                    this.battleQuestions.length
            }
        );


        this.battleQuestions.forEach(
            (
                question,
                index
            ) =>
            {
                console.log(
                    `Question ${index + 1}: ` +
                    `${question.question} ` +
                    `Answer = ${question.answer}`
                );
            }
        );


        // -----------------------------------------------------
        // SEND IDENTICAL LIST TO BOTH PLAYERS
        // -----------------------------------------------------

        this.broadcast(
            "startBattle",
            {
                battleId: this.battleId,
                totalQuestions:
                    this.totalQuestions,

                battleMode:
                    this.state.battleMode,

                difficulty:
                    this.state.difficulty,

                operations:
                    this.state.operations,

                questions:
                    this.battleQuestions
            }
        );
    }


    // =========================================================
    // HANDLE CORRECT ANSWER
    // =========================================================

    private handleCorrectAnswer(client: Client, message: any)
    {
        if (!this.battleStarted || this.opponentDeparted ||
            this.state.battleMode === "classwars" || message?.battleId !== this.battleId) return;
        const attacker = this.state.players.get(client.sessionId);
        if (!attacker) return;
        const accepted = !this.pausedBy && this.state.status !== "finished" &&
            this.state.players.size === 2 &&
            attacker.questionsCompleted < this.totalQuestions &&
            message.sequence === attacker.questionsCompleted + 1 &&
            message.answer === this.battleQuestions[attacker.questionsCompleted]?.answer;
        if (!accepted)
        {
            this.broadcast("battleAnswerResult", {
                battleId: this.battleId, sessionId: client.sessionId, round: 0,
                sequence: message.sequence ?? 0, accepted: false, completed: attacker.questionsCompleted
            });
            return;
        }

        let opponent: Scholar1v1PlayerState | undefined;
        this.state.players.forEach((player, sessionId) =>
        {
            if (sessionId !== client.sessionId)
                opponent = player;
        });

        if (!opponent)
            return;

        attacker.questionsCompleted++;
        opponent.hp = Math.max(0, opponent.hp - 1);
        this.broadcast("battleAnswerResult", {
            battleId: this.battleId, sessionId: client.sessionId, round: 0,
            sequence: message.sequence, accepted: true, completed: attacker.questionsCompleted
        });

        console.log(
            `${attacker.name} answered correctly. ` +
            `${opponent.name} HP = ${opponent.hp}. ` +
            `Progress = ${attacker.questionsCompleted}/${this.totalQuestions}`
        );

        if (opponent.hp <= 0 || attacker.questionsCompleted >= this.totalQuestions)
        {
            this.markBattleFinished(true);
            console.log(`${attacker.name} wins Scholar Showdown.`);
            this.broadcast("battleFinished", {
                winnerSessionId: client.sessionId,
                loserSessionId: opponent.id,
                winnerName: attacker.name,
                loserName: opponent.name
            });
        }
    }


    // =========================================================
    // GENERATE COMPLETE QUESTION LIST
    // =========================================================

    // One server-generated sequence per Class Wars round, shared by both players.
    // Use the existing Class Wars single-operation difficulty ranges.
    private generateClassWarsRoundQuestions(): BattleQuestion[]
    {
        const operations = this.getAvailableOperations();
        if (operations.length === 0)
            operations.push(this.ADDITION, this.SUBTRACTION, this.MULTIPLICATION, this.DIVISION);

        const difficulty = this.state.difficulty.toLowerCase();
        const addMax = difficulty === "hard" ? 50 : difficulty === "medium" ? 25 : 10;
        const multMax = difficulty === "hard" ? 12 : difficulty === "medium" ? 10 : 5;

        // Match the offline Class Wars mixed-operation generator: choose an
        // operation at random, avoiding repeated questions where possible.
        const questions: BattleQuestion[] = [];
        const used = new Set<string>();
        while (questions.length < 300)
        {
            let question: BattleQuestion;
            let attempts = 0;
            do
            {
                const operation = this.randomOperation(operations);
                if (operation === this.ADDITION || operation === this.SUBTRACTION)
                {
                    let a = this.randomInt(0, addMax);
                    let b = this.randomInt(0, addMax);
                    if (operation === this.ADDITION)
                        question = {question: `${a} + ${b} =`, answer: a + b};
                    else
                    {
                        if (b > a) [a, b] = [b, a];
                        question = {question: `${a} - ${b} =`, answer: a - b};
                    }
                }
                else
                {
                    const a = this.randomInt(1, multMax);
                    const b = this.randomInt(1, multMax);
                    question = operation === this.MULTIPLICATION
                        ? {question: `${a} × ${b} =`, answer: a * b}
                        : {question: `${a * b} ÷ ${a} =`, answer: b};
                }

                if (++attempts >= 100)
                {
                    used.clear();
                    break;
                }
            }
            while (used.has(question.question));

            used.add(question.question);
            questions.push(question);
        }
        return questions;
    }

    private generateQuestionList():
        BattleQuestion[]
    {
        const questions:
            BattleQuestion[] =
                [];


        const usedQuestions =
            new Set<string>();


        const availableOperations =
            this.getAvailableOperations();


        if (
            availableOperations.length === 0
        )
        {
            console.warn(
                "No Scholar operations were selected. " +
                "Defaulting to all operations."
            );


            availableOperations.push(
                this.ADDITION,
                this.SUBTRACTION,
                this.MULTIPLICATION,
                this.DIVISION
            );
        }


        const difficulty =
            this.state.difficulty.toLowerCase();


        // BEDMAS is only enabled when:
        // 1. Difficulty is Medium or Hard
        // 2. At least two different operations were selected.
        const bedmasEnabled =
            (
                difficulty === "medium" ||
                difficulty === "hard"
            ) &&
            availableOperations.length >= 2;


        // Medium:
        // About 40% of the battle uses BEDMAS.
        //
        // Hard:
        // About 70% of the battle uses BEDMAS,
        // and Hard BEDMAS questions can contain
        // three operations / more complex parentheses.
        const bedmasChance =
            difficulty === "hard"
                ? 0.70
                : difficulty === "medium"
                    ? 0.40
                    : 0;


        console.log(
            "Scholar question generation settings.",
            {
                difficulty:
                    difficulty,

                selectedOperationCount:
                    availableOperations.length,

                bedmasEnabled:
                    bedmasEnabled,

                bedmasChance:
                    bedmasChance
            }
        );


        let safetyAttempts =
            0;


        while (
            questions.length <
                this.totalQuestions &&
            safetyAttempts <
                10000
        )
        {
            safetyAttempts++;


            let question:
                BattleQuestion;


            const useBedmas =
                bedmasEnabled &&
                Math.random() <
                    bedmasChance;


            if (useBedmas)
            {
                question =
                    difficulty === "hard"
                        ? this.generateHardBedmas(
                            availableOperations
                        )
                        : this.generateMediumBedmas(
                            availableOperations
                        );
            }
            else
            {
                question =
                    this.generateSingleOperationQuestion(
                        availableOperations
                    );
            }


            if (
                usedQuestions.has(
                    question.question
                )
            )
            {
                continue;
            }


            usedQuestions.add(
                question.question
            );


            questions.push(
                question
            );
        }


        if (
            questions.length <
            this.totalQuestions
        )
        {
            console.error(
                "Only generated " +
                questions.length +
                " unique Scholar questions."
            );
        }


        return questions;
    }


    // =========================================================
    // SINGLE OPERATION QUESTION
    // =========================================================

    private generateSingleOperationQuestion(
        availableOperations: number[]
    ):
        BattleQuestion
    {
        const operation =
            this.randomOperation(
                availableOperations
            );


        switch (operation)
        {
            case this.ADDITION:
                return this.generateAddition();

            case this.SUBTRACTION:
                return this.generateSubtraction();

            case this.MULTIPLICATION:
                return this.generateMultiplication();

            case this.DIVISION:
                return this.generateDivision();
        }


        return this.generateAddition();
    }


    // =========================================================
    // MEDIUM BEDMAS
    // =========================================================

    private generateMediumBedmas(
        availableOperations: number[]
    ):
        BattleQuestion
    {
        // Medium uses two DIFFERENT selected operations.
        // Some questions have parentheses and some rely
        // directly on BEDMAS precedence.

        const operations =
            this.pickDifferentOperations(
                availableOperations,
                2
            );


        const op1 =
            operations[0];


        const op2 =
            operations[1];


        const useParentheses =
            Math.random() < 0.50;


        return this.buildTwoOperationBedmas(
            op1,
            op2,
            useParentheses,
            false
        );
    }


    // =========================================================
    // HARD BEDMAS
    // =========================================================

    private generateHardBedmas(
        availableOperations: number[]
    ):
        BattleQuestion
    {
        // Hard sometimes uses two operations and
        // sometimes three operations.
        //
        // With 3+ selected operations, Hard strongly
        // favours three-operation expressions.

        const canUseThree =
            availableOperations.length >= 3;


        const useThreeOperations =
            canUseThree
                ? Math.random() < 0.75
                : Math.random() < 0.45;


        if (!useThreeOperations)
        {
            const operations =
                this.pickDifferentOperations(
                    availableOperations,
                    2
                );


            return this.buildTwoOperationBedmas(
                operations[0],
                operations[1],
                Math.random() < 0.65,
                true
            );
        }


        // If only two operation types were selected,
        // one type can repeat in the three-operation
        // Hard expression.
        const op1 =
            this.randomOperation(
                availableOperations
            );


        let op2 =
            this.randomOperation(
                availableOperations
            );


        while (op2 === op1)
        {
            op2 =
                this.randomOperation(
                    availableOperations
                );
        }


        const op3 =
            this.randomOperation(
                availableOperations
            );


        return this.buildThreeOperationBedmas(
            op1,
            op2,
            op3
        );
    }


    // =========================================================
    // TWO-OPERATION BEDMAS BUILDER
    // =========================================================

    private buildTwoOperationBedmas(
        op1: number,
        op2: number,
        useParentheses: boolean,
        hard: boolean
    ):
        BattleQuestion
    {
        // Generate until we get a clean expression:
        // - integer final answer
        // - non-negative final answer
        // - division has no fractional intermediate result
        // - values remain reasonable for mental math

        for (
            let attempt = 0;
            attempt < 500;
            attempt++
        )
        {
            const maxNumber =
                hard
                    ? 18
                    : 12;


            const a =
                this.randomInt(
                    1,
                    maxNumber
                );


            const b =
                this.randomInt(
                    1,
                    maxNumber
                );


            const c =
                this.randomInt(
                    1,
                    maxNumber
                );


            let expression:
                string;


            let answer:
                number | null;


            if (useParentheses)
            {
                if (Math.random() < 0.50)
                {
                    // (a op1 b) op2 c

                    const first =
                        this.applyOperation(
                            a,
                            b,
                            op1
                        );


                    if (first === null)
                        continue;


                    answer =
                        this.applyOperation(
                            first,
                            c,
                            op2
                        );


                    expression =
                        `(${a} ${this.operationSymbol(op1)} ${b}) ` +
                        `${this.operationSymbol(op2)} ${c} =`;
                }
                else
                {
                    // a op1 (b op2 c)

                    const inside =
                        this.applyOperation(
                            b,
                            c,
                            op2
                        );


                    if (inside === null)
                        continue;


                    answer =
                        this.applyOperation(
                            a,
                            inside,
                            op1
                        );


                    expression =
                        `${a} ${this.operationSymbol(op1)} ` +
                        `(${b} ${this.operationSymbol(op2)} ${c}) =`;
                }
            }
            else
            {
                // No parentheses:
                // evaluate using true BEDMAS precedence.

                answer =
                    this.evaluateThreeValuesBedmas(
                        a,
                        op1,
                        b,
                        op2,
                        c
                    );


                expression =
                    `${a} ${this.operationSymbol(op1)} ${b} ` +
                    `${this.operationSymbol(op2)} ${c} =`;
            }


            if (
                answer === null ||
                !Number.isInteger(answer) ||
                answer < 0 ||
                answer > 250
            )
            {
                continue;
            }


            return {
                question:
                    expression,

                answer:
                    answer
            };
        }


        // Very unlikely fallback.
        return this.generateAddition();
    }


    // =========================================================
    // THREE-OPERATION HARD BEDMAS BUILDER
    // =========================================================

    private buildThreeOperationBedmas(
        op1: number,
        op2: number,
        op3: number
    ):
        BattleQuestion
    {
        for (
            let attempt = 0;
            attempt < 750;
            attempt++
        )
        {
            const a =
                this.randomInt(1, 15);

            const b =
                this.randomInt(1, 15);

            const c =
                this.randomInt(1, 12);

            const d =
                this.randomInt(1, 12);


            const style =
                this.randomInt(
                    0,
                    2
                );


            let expression:
                string;


            let answer:
                number | null;


            if (style === 0)
            {
                // (a op1 b) op2 c op3 d

                const first =
                    this.applyOperation(
                        a,
                        b,
                        op1
                    );


                if (first === null)
                    continue;


                answer =
                    this.evaluateThreeValuesBedmas(
                        first,
                        op2,
                        c,
                        op3,
                        d
                    );


                expression =
                    `(${a} ${this.operationSymbol(op1)} ${b}) ` +
                    `${this.operationSymbol(op2)} ${c} ` +
                    `${this.operationSymbol(op3)} ${d} =`;
            }
            else if (style === 1)
            {
                // a op1 (b op2 c) op3 d

                const inside =
                    this.applyOperation(
                        b,
                        c,
                        op2
                    );


                if (inside === null)
                    continue;


                answer =
                    this.evaluateThreeValuesBedmas(
                        a,
                        op1,
                        inside,
                        op3,
                        d
                    );


                expression =
                    `${a} ${this.operationSymbol(op1)} ` +
                    `(${b} ${this.operationSymbol(op2)} ${c}) ` +
                    `${this.operationSymbol(op3)} ${d} =`;
            }
            else
            {
                // a op1 b op2 (c op3 d)

                const inside =
                    this.applyOperation(
                        c,
                        d,
                        op3
                    );


                if (inside === null)
                    continue;


                answer =
                    this.evaluateThreeValuesBedmas(
                        a,
                        op1,
                        b,
                        op2,
                        inside
                    );


                expression =
                    `${a} ${this.operationSymbol(op1)} ${b} ` +
                    `${this.operationSymbol(op2)} ` +
                    `(${c} ${this.operationSymbol(op3)} ${d}) =`;
            }


            if (
                answer === null ||
                !Number.isInteger(answer) ||
                answer < 0 ||
                answer > 300
            )
            {
                continue;
            }


            return {
                question:
                    expression,

                answer:
                    answer
            };
        }


        return this.generateAddition();
    }


    // =========================================================
    // BEDMAS EVALUATION
    // =========================================================

    private evaluateThreeValuesBedmas(
        a: number,
        op1: number,
        b: number,
        op2: number,
        c: number
    ):
        number | null
    {
        const firstHigh =
            this.isHighPrecedence(
                op1
            );


        const secondHigh =
            this.isHighPrecedence(
                op2
            );


        // If op2 is × or ÷ while op1 is + or -,
        // op2 must happen first.
        if (
            !firstHigh &&
            secondHigh
        )
        {
            const right =
                this.applyOperation(
                    b,
                    c,
                    op2
                );


            if (right === null)
                return null;


            return this.applyOperation(
                a,
                right,
                op1
            );
        }


        // Otherwise left-to-right is correct:
        // ×/÷ have equal precedence,
        // +/- have equal precedence.
        const left =
            this.applyOperation(
                a,
                b,
                op1
            );


        if (left === null)
            return null;


        return this.applyOperation(
            left,
            c,
            op2
        );
    }


    // =========================================================
    // APPLY ONE OPERATION
    // =========================================================

    private applyOperation(
        a: number,
        b: number,
        operation: number
    ):
        number | null
    {
        switch (operation)
        {
            case this.ADDITION:

                return a + b;


            case this.SUBTRACTION:

                // Keep intermediate and final
                // subtraction results non-negative.
                if (a - b < 0)
                    return null;

                return a - b;


            case this.MULTIPLICATION:

                return a * b;


            case this.DIVISION:

                if (b === 0)
                    return null;


                if (a % b !== 0)
                    return null;


                return a / b;
        }


        return null;
    }


    // =========================================================
    // OPERATION HELPERS
    // =========================================================

    private operationSymbol(
        operation: number
    ):
        string
    {
        switch (operation)
        {
            case this.ADDITION:
                return "+";

            case this.SUBTRACTION:
                return "-";

            case this.MULTIPLICATION:
                return "×";

            case this.DIVISION:
                return "÷";
        }


        return "?";
    }


    private isHighPrecedence(
        operation: number
    ):
        boolean
    {
        return (
            operation ===
                this.MULTIPLICATION ||
            operation ===
                this.DIVISION
        );
    }


    private randomOperation(
        availableOperations: number[]
    ):
        number
    {
        return availableOperations[
            this.randomInt(
                0,
                availableOperations.length - 1
            )
        ];
    }


    private pickDifferentOperations(
        availableOperations: number[],
        count: number
    ):
        number[]
    {
        const shuffled =
            [...availableOperations];


        for (
            let i =
                shuffled.length - 1;
            i > 0;
            i--
        )
        {
            const j =
                this.randomInt(
                    0,
                    i
                );


            const temp =
                shuffled[i];


            shuffled[i] =
                shuffled[j];


            shuffled[j] =
                temp;
        }


        return shuffled.slice(
            0,
            Math.min(
                count,
                shuffled.length
            )
        );
    }


    // =========================================================
    // AVAILABLE OPERATIONS
    // =========================================================

    private getAvailableOperations():
        number[]
    {
        const operations:
            number[] =
                [];


        if (
            (
                this.state.operations &
                this.ADDITION
            ) !== 0
        )
        {
            operations.push(
                this.ADDITION
            );
        }


        if (
            (
                this.state.operations &
                this.SUBTRACTION
            ) !== 0
        )
        {
            operations.push(
                this.SUBTRACTION
            );
        }


        if (
            (
                this.state.operations &
                this.MULTIPLICATION
            ) !== 0
        )
        {
            operations.push(
                this.MULTIPLICATION
            );
        }


        if (
            (
                this.state.operations &
                this.DIVISION
            ) !== 0
        )
        {
            operations.push(
                this.DIVISION
            );
        }


        return operations;
    }


    // =========================================================
    // ADDITION
    // =========================================================

    private generateAddition():
        BattleQuestion
    {
        const maxNumber =
            this.getAdditionSubtractionMax();


        const a =
            this.randomInt(
                0,
                maxNumber
            );


        const b =
            this.randomInt(
                0,
                maxNumber
            );


        return {
            question:
                `${a} + ${b} =`,

            answer:
                a + b
        };
    }


    // =========================================================
    // SUBTRACTION
    // =========================================================

    private generateSubtraction():
        BattleQuestion
    {
        const maxNumber =
            this.getAdditionSubtractionMax();


        let a =
            this.randomInt(
                0,
                maxNumber
            );


        let b =
            this.randomInt(
                0,
                maxNumber
            );


        // Keep answers non-negative,
        // matching Training and Class Wars.
        if (b > a)
        {
            const temp =
                a;

            a =
                b;

            b =
                temp;
        }


        return {
            question:
                `${a} - ${b} =`,

            answer:
                a - b
        };
    }


    // =========================================================
    // MULTIPLICATION
    // =========================================================

    private generateMultiplication():
        BattleQuestion
    {
        const maxFactor =
            this.getMultiplicationDivisionMax();


        const a =
            this.randomInt(
                1,
                maxFactor
            );


        const b =
            this.randomInt(
                1,
                maxFactor
            );


        return {
            question:
                `${a} × ${b} =`,

            answer:
                a * b
        };
    }


    // =========================================================
    // DIVISION
    // =========================================================

    private generateDivision():
        BattleQuestion
    {
        const maxFactor =
            this.getMultiplicationDivisionMax();


        const divisor =
            this.randomInt(
                1,
                maxFactor
            );


        const answer =
            this.randomInt(
                1,
                maxFactor
            );


        // Build the dividend from the answer
        // so division always results in a
        // whole number.
        const dividend =
            divisor *
            answer;


        return {
            question:
                `${dividend} ÷ ${divisor} =`,

            answer:
                answer
        };
    }


    // =========================================================
    // ADDITION / SUBTRACTION DIFFICULTY
    // =========================================================

    private getAdditionSubtractionMax():
        number
    {
        switch (
            this.state.difficulty
                .toLowerCase()
        )
        {
            case "easy":

                return 10;


            case "medium":

                return 50;


            case "hard":

                return 100;
        }


        return 10;
    }


    // =========================================================
    // MULTIPLICATION / DIVISION DIFFICULTY
    // =========================================================

    private getMultiplicationDivisionMax():
        number
    {
        switch (
            this.state.difficulty
                .toLowerCase()
        )
        {
            case "easy":

                return 5;


            case "medium":

                return 8;


            case "hard":

                return 12;
        }


        return 5;
    }


    // =========================================================
    // RANDOM INTEGER
    // =========================================================

    private randomInt(
        min: number,
        max: number
    ):
        number
    {
        return Math.floor(
            Math.random() *
            (
                max -
                min +
                1
            )
        ) + min;
    }


    // =========================================================
    // PLAYER LEAVES
    // =========================================================

    onLeave(
        client: Client
    )
    {
        const player =
            this.state.players.get(
                client.sessionId
            );


        if (player)
        {
            console.log(
                "Scholar left:",
                player.name
            );
        }


        if (this.battleStarted && player)
        {
            this.opponentDeparted = true;
            this.rematchAllowed = false;
            this.rematchReady.clear();
            this.onlineClassWars?.playerLeft(client.sessionId);
            this.pausedBy = "";
            this.markBattleFinished(false);
            this.broadcastPause(true);
        }
        this.classWarsPartyRoles.delete(client.sessionId);

        this.classWarsPartySessions.delete(
            client.sessionId
        );


        this.state.players.delete(
            client.sessionId
        );


        if (
            this.state.hostSessionId ===
            client.sessionId
        )
        {
            this.state.hostSessionId =
                "";
        }


        if (
            this.state.players.size < 2 &&
            this.state.status !== "finished"
        )
        {
            this.state.status =
                "waiting";
        }
    }


    // =========================================================
    // DISPOSE
    // =========================================================

    onDispose()
    {
        this.battleQuestions =
            [];


        this.classWarsPartySessions.clear();
        this.classWarsPartyRoles.clear();
        this.onlineClassWars?.dispose();
        this.onlineClassWars = undefined;


        console.log(
            "Scholar 1v1 room disposed."
        );
    }
}