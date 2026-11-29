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
    isHost?: boolean;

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

    state =
        new Scholar1v1State();

    // ...
}
