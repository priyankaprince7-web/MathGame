import {
    Schema,
    MapSchema,
    type
} from "@colyseus/schema";


// =========================================================
// PLAYER STATE
// =========================================================

export class Scholar1v1PlayerState extends Schema
{
    @type("string")
    id: string = "";

    @type("string")
    name: string = "";

    @type("boolean")
    connected: boolean = true;

    @type("boolean")
    ready: boolean = false;


    // =====================================================
    // WARRIOR
    // =====================================================

    @type("number")
    number: number = 0;

    @type("number")
    helmet: number = 0;

    @type("number")
    weapon: number = 0;

    @type("number")
    shield: number = 0;

    @type("number")
    companion: number = 0;
}


// =========================================================
// ROOM STATE
// =========================================================

export class Scholar1v1State extends Schema
{
    @type("string")
    arenaName: string = "";

    @type("string")
    status: string = "waiting";

    @type("string")
    hostSessionId: string = "";


    // =====================================================
    // ARENA SETTINGS
    // =====================================================

    @type("string")
    difficulty: string = "";

    @type("number")
    operations: number = 0;


    // =====================================================
    // PLAYERS
    // =====================================================

    @type({
        map: Scholar1v1PlayerState
    })
    players =
        new MapSchema<Scholar1v1PlayerState>();
}
