CLASS WARS ONLINE - SERVER STEP

Replace:
1. Scholar1v1Room.ts with the included Scholar1v1Room.ts.
2. Scholar1v1State.ts is included unchanged for convenience. No schema change is required yet.

New server messages:
- updateArenaSettings
  Host-only. Updates arenaName, battleMode, difficulty, operations without leaving the room.
  Resets both players' ready state and clears previously submitted Class Wars teams.
  Broadcasts arenaSettings.

- setClassWarsParty
  Accepts exactly 3 members.
  Forces slot 1 to isLeader=true.
  Broadcasts classWarsParty with the sender sessionId.

Class Wars ready behavior:
- setReady(true) is rejected until that client has submitted a valid 3-member Class Wars party.
- Lone Warrior ready behavior remains unchanged.

TEST BEFORE BATTLE MANAGER CHANGES:
A. Host creates Class Wars arena.
B. Joiner joins; both custom warriors appear.
C. Both clients should see Choose Classmates rather than Ready.
D. Host chooses 3 and finishes. Host should wait.
E. Joiner chooses 3 and finishes.
F. Server should log both submitted parties and then both ready.
G. Both clients should receive startBattle with battleMode=classwars and navigate to CWBattlePanel.

After this passes, the next step is to modify ClassWarsBattleManager to add Online mode and spawn the opponent party from Scholar1v1NetworkManager.OpponentClassWarsParty.
