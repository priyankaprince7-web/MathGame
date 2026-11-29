import {
    defineServer,
    defineRoom,
    monitor,
    playground,
    createRouter,
    createEndpoint,
} from "colyseus";

import express from "express";
import path from "path";
import { fileURLToPath } from "url";

import {
    TournamentRoom
} from "./rooms/TournamentRoom.js";

import {
    SinglePlayerControllerRoom
} from "./rooms/SinglePlayerControllerRoom.js";

import {
    MultiplayerRoom
} from "./rooms/MultiplayerRoom.js";

import {
    Scholar1v1Room
} from "./rooms/Scholar1v1Room.js";

import {
    ScholarMatchmakingRoom
} from "./rooms/ScholarMatchmakingRoom.js";


// =========================================================
// PATH SETUP
// =========================================================

const __filename =
    fileURLToPath(import.meta.url);

const __dirname =
    path.dirname(__filename);


// =========================================================
// COLYSEUS SERVER
// =========================================================

const server = defineServer({

    // =====================================================
    // ROOMS
    // =====================================================

    rooms: {

        // Existing rooms
        tournament:
            defineRoom(
                TournamentRoom
            ),

        singleplayer_controller:
            defineRoom(
                SinglePlayerControllerRoom
            ),

        multiplayer:
            defineRoom(
                MultiplayerRoom
            ),


        // ---------------------------------------------
        // SCHOLAR SHOWDOWN 1V1 BATTLE ROOM
        // ---------------------------------------------
        //
        // Used by:
        // - Named Host / Join arenas
        // - Online matches after matchmaking
        // ---------------------------------------------

        scholar_1v1:
            defineRoom(
                Scholar1v1Room
            )
            .filterBy([
                "mode",
                "arenaName"
            ]),


        // ---------------------------------------------
        // SCHOLAR SHOWDOWN MMR MATCHMAKING
        // ---------------------------------------------
        //
        // Online players enter this room first.
        //
        // ScholarMatchmakingRoom finds compatible
        // opponents and reserves both players inside
        // the same scholar_1v1 battle room.
        // ---------------------------------------------

        scholar_matchmaking:
            defineRoom(
                ScholarMatchmakingRoom
            ),
    },


    // =====================================================
    // API ROUTES
    // =====================================================

    routes: createRouter({

        api_hello:
            createEndpoint(
                "/api/hello",
                {
                    method: "GET"
                },
                async () => {

                    return {
                        message:
                            "Hello World"
                    };
                }
            )
    }),


    // =====================================================
    // EXPRESS
    // =====================================================

    express: (app) => {

        app.use(
            express.static(
                path.join(
                    process.cwd(),
                    "docs"
                )
            )
        );


        app.get(
            "/hi",
            (req, res) => {

                res.send(
                    "It's time to kick ass and chew bubblegum!"
                );
            }
        );


        app.use(
            "/monitor",
            monitor()
        );


        if (
            process.env.NODE_ENV !==
            "production"
        )
        {
            app.use(
                "/",
                playground()
            );
        }
    }
});


export default server;