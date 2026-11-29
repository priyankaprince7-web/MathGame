import {
    Room,
    Client,
    matchMaker
} from "colyseus";

import {
    ScholarMatchmakingState
} from "./schema/ScholarMatchmakingState.js";


// =========================================================
// JOIN OPTIONS
// =========================================================

type MatchmakingJoinOptions =
{
    // Matchmaking
    mmr?: number;

    // Player
    playerName?: string;

    number?: number;
    helmet?: number;
    weapon?: number;
    shield?: number;
    companion?: number;
};


// =========================================================
// WAITING PLAYER
// =========================================================

type WaitingPlayer =
{
    client: Client;

    mmr: number;

    joinedAt: number;

    options: MatchmakingJoinOptions;

    matching: boolean;
};


// =========================================================
// SCHOLAR MATCHMAKING ROOM
// =========================================================

export class ScholarMatchmakingRoom extends Room
{
    // This is NOT the battle room.
    // It is only the waiting/matchmaking room.
    //
    // We allow many players to wait here.
    maxClients = 100;

    state =
        new ScholarMatchmakingState();


    private waitingPlayers:
        Map<string, WaitingPlayer> =
            new Map();


    private matchmakingInterval:
        ReturnType<typeof setInterval> |
        undefined;


    // =====================================================
    // CREATE
    // =====================================================

    onCreate()
    {
        this.state.waitingPlayers = 0;


        console.log(
            "Scholar matchmaking room created."
        );


        // Check the waiting pool every second.
        this.matchmakingInterval =
            setInterval(
                () =>
                {
                    void this.tryMatchPlayers();
                },
                1000
            );
    }


    // =====================================================
    // PLAYER JOINS MATCHMAKING
    // =====================================================

    onJoin(
        client: Client,
        options: MatchmakingJoinOptions
    )
    {
        const mmr =
            this.getSafeMMR(
                options.mmr
            );


        const player:
            WaitingPlayer =
        {
            client:
                client,

            mmr:
                mmr,

            joinedAt:
                Date.now(),

            options:
            {
                mmr:
                    mmr,

                playerName:
                    options.playerName ??
                    "Scholar",

                number:
                    options.number ?? 0,

                helmet:
                    options.helmet ?? 0,

                weapon:
                    options.weapon ?? 0,

                shield:
                    options.shield ?? 0,

                companion:
                    options.companion ?? 0
            },

            matching:
                false
        };


        this.waitingPlayers.set(
            client.sessionId,
            player
        );


        this.updateWaitingCount();


        console.log(
            "Scholar entered matchmaking:",
            {
                player:
                    player.options.playerName,

                sessionId:
                    client.sessionId,

                mmr:
                    player.mmr,

                waitingPlayers:
                    this.waitingPlayers.size
            }
        );


        // Don't wait for the next interval if
        // another compatible player is already here.
        void this.tryMatchPlayers();
    }


    // =====================================================
    // SAFE MMR
    // =====================================================

    private getSafeMMR(
        value: number | undefined
    ): number
    {
        if (
            typeof value !== "number" ||
            !Number.isFinite(value)
        )
        {
            return 1000;
        }


        return Math.round(value);
    }


    // =====================================================
    // TRY MATCH PLAYERS
    // =====================================================

    private async tryMatchPlayers()
    {
        const players =
            Array.from(
                this.waitingPlayers.values()
            )
            .filter(
                player =>
                    !player.matching
            )
            .sort(
                (a, b) =>
                    a.joinedAt -
                    b.joinedAt
            );


        if (players.length < 2)
            return;


        // Start with the player who has been
        // waiting the longest.
        for (
            let i = 0;
            i < players.length;
            i++
        )
        {
            const playerA =
                players[i];


            if (
                playerA.matching ||
                !this.waitingPlayers.has(
                    playerA.client.sessionId
                )
            )
            {
                continue;
            }


            let bestOpponent:
                WaitingPlayer |
                null =
                    null;

            let bestDifference =
                Number.MAX_SAFE_INTEGER;


            // ---------------------------------------------
            // FIND BEST COMPATIBLE OPPONENT
            // ---------------------------------------------

            for (
                let j = i + 1;
                j < players.length;
                j++
            )
            {
                const playerB =
                    players[j];


                if (
                    playerB.matching ||
                    !this.waitingPlayers.has(
                        playerB.client.sessionId
                    )
                )
                {
                    continue;
                }


                const difference =
                    Math.abs(
                        playerA.mmr -
                        playerB.mmr
                    );


                const allowedDifference =
                    this.getAllowedMMRDifference(
                        playerA,
                        playerB
                    );


                if (
                    difference <=
                    allowedDifference
                )
                {
                    if (
                        difference <
                        bestDifference
                    )
                    {
                        bestDifference =
                            difference;

                        bestOpponent =
                            playerB;
                    }
                }
            }


            if (!bestOpponent)
                continue;


            // Lock both while the asynchronous
            // reservation work is happening.
            playerA.matching = true;
            bestOpponent.matching = true;


            await this.createMatch(
                playerA,
                bestOpponent
            );
        }
    }


    // =====================================================
    // ALLOWED MMR DIFFERENCE
    // =====================================================

    private getAllowedMMRDifference(
        playerA: WaitingPlayer,
        playerB: WaitingPlayer
    ): number
    {
        const now =
            Date.now();


        const waitingA =
            (
                now -
                playerA.joinedAt
            ) / 1000;


        const waitingB =
            (
                now -
                playerB.joinedAt
            ) / 1000;


        // Use the player who has been waiting
        // the longest when widening the range.
        const longestWait =
            Math.max(
                waitingA,
                waitingB
            );


        // Initial search:
        // +/- 100 MMR
        if (longestWait < 10)
        {
            return 100;
        }


        // After 10 seconds:
        // +/- 200 MMR
        if (longestWait < 20)
        {
            return 200;
        }


        // After 20 seconds:
        // +/- 300 MMR
        if (longestWait < 30)
        {
            return 300;
        }


        // After 30 seconds:
        // +/- 500 MMR
        return 500;
    }


    // =====================================================
    // CREATE MATCH
    // =====================================================

    private async createMatch(
        playerA: WaitingPlayer,
        playerB: WaitingPlayer
    )
    {
        try
        {
            const difference =
                Math.abs(
                    playerA.mmr -
                    playerB.mmr
                );


            console.log(
                "Creating Scholar MMR match:",
                {
                    playerA:
                        playerA.options.playerName,

                    mmrA:
                        playerA.mmr,

                    playerB:
                        playerB.options.playerName,

                    mmrB:
                        playerB.mmr,

                    difference:
                        difference
                }
            );


            // ---------------------------------------------
            // CREATE THE ACTUAL BATTLE ROOM
            // ---------------------------------------------

            const battleRoom =
                await matchMaker.createRoom(
                    "scholar_1v1",
                    {
                        mode:
                            "online",

                        arenaName:
                            "",

                        difficulty:
                            "easy",

                        operations:
                            15
                    }
                );


            // ---------------------------------------------
            // RESERVE PLAYER A
            // ---------------------------------------------

            const reservationA =
                await matchMaker.reserveSeatFor(
                    battleRoom,
                    {
                        mode:
                            "online",

                        arenaName:
                            "",

                        difficulty:
                            "easy",

                        operations:
                            15,

                        mmr:
                            playerA.mmr,

                        playerName:
                            playerA.options.playerName,

                        number:
                            playerA.options.number,

                        helmet:
                            playerA.options.helmet,

                        weapon:
                            playerA.options.weapon,

                        shield:
                            playerA.options.shield,

                        companion:
                            playerA.options.companion
                    }
                );


            // ---------------------------------------------
            // RESERVE PLAYER B
            // ---------------------------------------------

            const reservationB =
                await matchMaker.reserveSeatFor(
                    battleRoom,
                    {
                        mode:
                            "online",

                        arenaName:
                            "",

                        difficulty:
                            "easy",

                        operations:
                            15,

                        mmr:
                            playerB.mmr,

                        playerName:
                            playerB.options.playerName,

                        number:
                            playerB.options.number,

                        helmet:
                            playerB.options.helmet,

                        weapon:
                            playerB.options.weapon,

                        shield:
                            playerB.options.shield,

                        companion:
                            playerB.options.companion
                    }
                );


            // ---------------------------------------------
            // REMOVE FROM WAITING POOL
            // ---------------------------------------------

            this.waitingPlayers.delete(
                playerA.client.sessionId
            );

            this.waitingPlayers.delete(
                playerB.client.sessionId
            );


            this.updateWaitingCount();


            // ---------------------------------------------
            // SEND EACH PLAYER THEIR OWN RESERVATION
            // ---------------------------------------------

            playerA.client.send(
                "matchFound",
                reservationA
            );


            playerB.client.send(
                "matchFound",
                reservationB
            );


            console.log(
                "Scholar MMR match found:",
                {
                    playerA:
                        playerA.options.playerName,

                    playerB:
                        playerB.options.playerName,

                    mmrA:
                        playerA.mmr,

                    mmrB:
                        playerB.mmr,

                    difference:
                        difference,

                    battleRoomId:
                        battleRoom.roomId
                }
            );
        }
        catch (error)
        {
            console.error(
                "Failed to create Scholar MMR match:",
                error
            );


            // Allow both players to be considered
            // again on the next matchmaking pass.
            playerA.matching = false;
            playerB.matching = false;


            playerA.client.send(
                "matchmakingError",
                {
                    message:
                        "Could not create match."
                }
            );


            playerB.client.send(
                "matchmakingError",
                {
                    message:
                        "Could not create match."
                }
            );
        }
    }


    // =====================================================
    // WAITING COUNT
    // =====================================================

    private updateWaitingCount()
    {
        this.state.waitingPlayers =
            this.waitingPlayers.size;
    }


    // =====================================================
    // PLAYER LEAVES
    // =====================================================

    onLeave(
        client: Client
    )
    {
        const player =
            this.waitingPlayers.get(
                client.sessionId
            );


        if (player)
        {
            console.log(
                "Scholar left matchmaking:",
                {
                    player:
                        player.options.playerName,

                    mmr:
                        player.mmr
                }
            );
        }


        this.waitingPlayers.delete(
            client.sessionId
        );


        this.updateWaitingCount();
    }


    // =====================================================
    // DISPOSE
    // =====================================================

    onDispose()
    {
        if (
            this.matchmakingInterval !==
            undefined
        )
        {
            clearInterval(
                this.matchmakingInterval
            );

            this.matchmakingInterval =
                undefined;
        }


        this.waitingPlayers.clear();


        console.log(
            "Scholar matchmaking room disposed."
        );
    }
}