import {
    Schema,
    type
} from "@colyseus/schema";


export class ScholarMatchmakingState
    extends Schema
{
    @type("number")
    waitingPlayers: number = 0;
}