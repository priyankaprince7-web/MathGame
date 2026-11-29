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


        let safetyAttempts =
            0;


        while (
            questions.length <
                this.totalQuestions &&
            safetyAttempts <
                5000
        )
        {
            safetyAttempts++;


            // Pick one of the host-selected
            // operations randomly.
            const operation =
                availableOperations[
                    this.randomInt(
                        0,
                        availableOperations.length - 1
                    )
                ];


            let question:
                BattleQuestion;


            switch (operation)
            {
                case this.ADDITION:

                    question =
                        this.generateAddition();

                    break;


                case this.SUBTRACTION:

                    question =
                        this.generateSubtraction();

                    break;


                case this.MULTIPLICATION:

                    question =
                        this.generateMultiplication();

                    break;


                case this.DIVISION:

                    question =
                        this.generateDivision();

                    break;


                default:

                    continue;
            }


            // Do not use the exact same displayed
            // question twice during one battle.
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