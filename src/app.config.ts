import {
    defineServer,
    defineRoom,
    QueueRoom,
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

// Scholar Showdown 1v1 room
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
        // SCHOLAR SHOWDOWN 1V1 MATCH ROOM
        // ---------------------------------------------
        //
        // Named Host / Join arenas still use this room
        // directly.
        //
        // Online MMR matchmaking will also create this
        // room after two compatible players are found.
        // ---------------------------------------------

        scholar_1v1:
            defineRoom(Scholar1v1Room)
                .filterBy([
                    "mode",
                    "arenaName"
                ]),


        // ---------------------------------------------
        // SCHOLAR SHOWDOWN ONLINE MMR QUEUE
        // ---------------------------------------------
        //
        // Players enter this room first when they press
        // Online.
        //
        // The queue groups two players whose MMRs are
        // within 100 points of one another.
        //
        // After waiting long enough, Colyseus can give
        // a player priority so that they are not stuck
        // searching forever.
        //
        // Once matched, both players receive reserved
        // seats in a new scholar_1v1 room.
        // ---------------------------------------------

        scholar_1v1_queue:
            defineRoom(
                QueueRoom,
                {
                    // Actual battle room created after
                    // matchmaking succeeds.
                    matchRoomName:
                        "scholar_1v1",

                    // Scholar Showdown Online is 1v1.
                    maxPlayers:
                        2,

                    // Keep waiting for two real players.
                    // Do NOT create bot/incomplete matches.
                    allowIncompleteGroups:
                        false,

                    // Initial MMR compatibility.
                    compare: (
                        client,
                        group
                    ) => {

                        const difference =
                            Math.abs(
                                client.rank -
                                group.averageRank
                            );

                        return difference <= 100;
                    }
                }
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