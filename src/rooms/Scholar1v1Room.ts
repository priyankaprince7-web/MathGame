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


                player.ready =
                    ready;


                console.log(
                    `${player.name} ready = ${ready}`
                );


                this.checkReadyState();
            }
        );


        // -----------------------------------------------------
        // CORRECT ANSWER MESSAGE
        // -----------------------------------------------------

        this.onMessage(
            "correctAnswer",
            (client: Client) =>
            {
                this.handleCorrectAnswer(client);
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

    private handleCorrectAnswer(client: Client)
    {
        if (!this.battleStarted || this.state.status === "finished")
            return;

        const attacker = this.state.players.get(client.sessionId);
        if (!attacker || attacker.questionsCompleted >= this.totalQuestions)
            return;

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

        console.log(
            `${attacker.name} answered correctly. ` +
            `${opponent.name} HP = ${opponent.hp}. ` +
            `Progress = ${attacker.questionsCompleted}/${this.totalQuestions}`
        );

        if (opponent.hp <= 0 || attacker.questionsCompleted >= this.totalQuestions)
        {
            this.state.status = "finished";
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
            this.state.players.size < 2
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


        console.log(
            "Scholar 1v1 room disposed."
        );
    }
}