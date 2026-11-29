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

import { TournamentRoom } from "./rooms/TournamentRoom.js";
import { SinglePlayerControllerRoom } from "./rooms/SinglePlayerControllerRoom.js";
import { MultiplayerRoom } from "./rooms/MultiplayerRoom.js";

// NEW Scholar Showdown 1v1 room
import { Scholar1v1Room } from "./rooms/Scholar1v1Room.js";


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
            defineRoom(TournamentRoom),

        singleplayer_controller:
            defineRoom(
                SinglePlayerControllerRoom
            ),

        multiplayer:
            defineRoom(
                MultiplayerRoom
            ),


        // ---------------------------------------------
        // NEW SCHOLAR SHOWDOWN 1V1
        // ---------------------------------------------

        scholar_1v1: defineRoom(Scholar1v1Room)
            .filterBy(["mode", "arenaName"]),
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

        // Existing static website / old controller
        app.use(
            express.static(
                path.join(
                    process.cwd(),
                    "docs"
                )
            )
        );


        // Test route
        app.get(
            "/hi",
            (req, res) => {

                res.send(
                    "It's time to kick ass and chew bubblegum!"
                );
            }
        );


        // Colyseus monitor
        app.use(
            "/monitor",
            monitor()
        );


        // Development playground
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