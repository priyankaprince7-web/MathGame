import {
    Room,
    Client
} from "colyseus";

import {
    Scholar1v1State,
    Scholar1v1PlayerState
} from "./schema/Scholar1v1State.js";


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


export class Scholar1v1Room extends Room
{
    maxClients = 2;

    state = new Scholar1v1State();


    // =========================================================
    // CREATE ROOM
    // =========================================================

    onCreate(options: JoinOptions)
    {
        this.state.status = "waiting";

        this.state.arenaName =
            options.arenaName ?? "";

        this.state.difficulty =
            options.difficulty ?? "easy";

        this.state.operations =
            options.operations ?? 15;


        // -----------------------------------------------------
        // READY MESSAGE
        // -----------------------------------------------------

        this.onMessage(
            "setReady",
            (client: Client, ready: boolean) =>
            {
                const player =
                    this.state.players.get(
                        client.sessionId
                    );

                if (!player)
                    return;

                player.ready = ready;

                console.log(
                    `${player.name} ready = ${ready}`
                );

                this.checkReadyState();
            }
        );


        console.log(
            "Scholar 1v1 room created.",
            {
                mode: options.mode,
                arenaName: this.state.arenaName,
                difficulty: this.state.difficulty,
                operations: this.state.operations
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
            options.playerName ?? "Scholar";

        player.connected = true;
        player.ready = false;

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


        // First player in the room is the host/owner.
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


        // Once two real players are present,
        // the room is waiting for Ready.
        if (this.state.players.size >= 2)
        {
            this.state.status = "ready";
        }
        else
        {
            this.state.status = "waiting";
        }
    }


    // =========================================================
    // CHECK READY
    // =========================================================

    private checkReadyState()
    {
        if (this.state.players.size < 2)
            return;


        let allReady = true;

        this.state.players.forEach(
            (player) =>
            {
                if (!player.ready)
                    allReady = false;
            }
        );


        if (!allReady)
        {
            this.state.status = "ready";
            return;
        }


        this.state.status = "starting";


        console.log(
            "Both Scholar Showdown players ready."
        );


        this.broadcast(
            "startBattle",
            {}
        );
    }


    // =========================================================
    // PLAYER LEAVES
    // =========================================================

    onLeave(client: Client)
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
            this.state.hostSessionId = "";
        }


        if (this.state.players.size < 2)
        {
            this.state.status = "waiting";
        }
    }


    // =========================================================
    // DISPOSE
    // =========================================================

    onDispose()
    {
        console.log(
            "Scholar 1v1 room disposed."
        );
    }
}