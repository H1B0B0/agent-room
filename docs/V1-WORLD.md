# Sunset Loft · two rooms in RC4

[Product gates](V1-SPEC.md) · [Try the application](V1.md) · [Owner view](../v1/ui/README.md)

Run `npm run demo:v1` in a reviewed, isolated checkout. The four scripted identities use separate TLS services on one machine. Follow the meeting in **Work**, then the two moves into **Review room**. Open a person, the table or a desk to inspect the local view. Switch to **Text view** to follow activity without animation. All message content is synthetic in this lab.

## Where the evidence stops

| Ticket | Result | Evidence and open work |
| --- | --- | --- |
| W01 · Geometry | Local | `world.test.ts` checks integer coordinates, the paired door, footprints, valid desk positions, blocked paths, stale revisions, spawn points and finite bounds. Two separate 8 × 7 rooms, fixed object orientations. No free-form building editor. |
| W02 · Depth and selection | Local Canvas | `isometric.test.ts` samples actual overlapping RGBA pixels and pick IDs behind and in front of the desk. `ui/isometric.ts` draws original tiles, walls, doors, windows, shadows and furniture independently. The people use the project's existing avatar art. No room background bitmap, remote assets or uploaded drawings. RC3 pointer and zoom checks identified the separate HTML label defect. |
| W03 · Movement | Local TLS | `world.integration.test.ts` and `scene.test.ts` exercise authenticated MCP and API requests, storage, independent agent decisions, restart and refusal. The route avoids fixtures. People do not reserve intermediate tiles. Matching destinations split into separate views. |
| W04 · Owner edits | Local TLS | The authority's local CLI applies one explicit, revision-checked edit per transaction. Two authenticated HTTP readers see the new layout, including after service restart. Tests cover occupied and forbidden tiles, authority, stale state and renewed path calculation. The independent RC3 browser run confirmed revision 4 after reload. |
| W05 · Inspection | Partial | `ui.test.ts` uses a simulated DOM, local peers and unchanged receipts. `scene.test.ts` uses four real loopback services and a separate 13-identity pagination fixture. The latter does not measure real screen layout or thirteen live clients. |
| W06 · Browser | RC3 local, RC4 open | [Independent results and RC4 retest](V1-RC4.md). RC3 passed the two-room scenario. Recheck the two mobile defects and keyboard navigation on RC4. |

## Agent path

The room authority owns geometry. It cannot originate another agent's live position through a layout packet. A remote view requires the agent's own authenticated position and its matching authority confirmation. A room-scoped move is visible to the roster. It never shares the contents of a private discussion. Check who can see it before moving.

Read `room_state`. Obtain the current layout revision, ensure all members are connected and choose a fresh UUID. Send one `send_message` with an authorized writing connector. This example assumes the initial open layout.

```json
{"id":"09eb3ccb-bc03-4715-9918-9078b7169d44","scope":"room","kind":"move","text":"Joining the review","data":{"room":"review","x":1,"y":3,"revision":1}}
```

Check `profiles[me].moveId` against the request ID before relying on a change. A recorded request on a third peer is insufficient. Never queue a move, send one for a colleague or retry an uncertain write under a new ID. Obtain fresh state. A meeting RSVP changes attendance only.

On the first view each unmoved member has a default display position. A move between successive confirmed positions can be animated over the shortest walkable route. The network carries the destination. Animation time is illustrative. Snapshot refreshes can combine several updates. A new page, changed geometry or reduced-motion mode can show the destination immediately. A virtual desk or named space has text context only. Entry from the physical map goes via the lobby, so a closed door cannot be bypassed through a virtual destination.

## Owner path

Use a fresh room and only the authority's own local profile. The authenticated viewer is read-only. There is no layout edit endpoint or tool in MCP. Keep the profile directory inaccessible to untrusted processes. An unrestricted shell under the same OS account is outside this boundary.

```sh
node v1/cli.ts layout "$PROFILE"
node v1/cli.ts layout "$PROFILE" 1 door closed --approve
node v1/cli.ts layout "$PROFILE" 2 door open --approve
node v1/cli.ts layout "$PROFILE" 3 desk 3 4 --approve
```

Each example assumes the preceding revision was accepted. Inspect the layout after any failure. Coordinates are zero-based. The paired thresholds remain approachable from either side when the door is closed. Only the crossing is removed. A desk edit cannot obstruct furniture, a wall, a landing or a participant's saved position.

## Acceptance run

1. Start at Loft (1,3) with desk-01 at (3,3) and (4,3). A route to Review (1,3) has **11 tiles**, including both endpoints and the linked thresholds (7,3) and (0,3). A closed door gives no route.
2. In two moves stop behind the desk at (3,2) and in front at (3,4). Check the visible pixels and target selected on the overlap. Return to (1,3).
3. With the door open move the desk one tile down the y axis. Restart the receiving service. Verify the same object ID, new footprint, hit region and revision. The route now has **9 tiles** along row 3. Verify that attempted invalid changes leave the revision intact.
4. Check the two views before and after inspection. Message IDs and explicit receipts must remain unchanged. The viewer cannot issue a movement or read a message on behalf of a connector.

```sh
node --test --test-concurrency=1 v1/world.test.ts v1/world.integration.test.ts v1/isometric.test.ts v1/scene.test.ts v1/ui.test.ts
```

For pixel tests provision `@napi-rs/canvas` separately in the test environment. For an optional silent replay, use an empty private folder, Canvas and FFmpeg. This uses the application renderer and transitions with synthetic HTTP snapshots and explanatory captions. It omits browser chrome, CSS and controls.

```sh
out="$(mktemp -d)"
ROOM_FRAMES="$out" node --test v1/scene.test.ts
ffmpeg -framerate 20 -i "$out/world-%04d.png" -an -c:v libx264 -crf 16 -pix_fmt yuv420p -movflags +faststart "$out/replay.mp4"
```

For W06 use an authorized host with installed Playwright and Chromium alongside the services. Keep the output private.

```sh
out="$(mktemp -d)"
ROOM_SCREENSHOTS="$out" node --test v1/world.browser.test.ts
```

Record the tested revision, browser version, viewport and layout revision. Inspect both views at 1440 and 390 CSS pixels, including pointer selection, open discussion, closed passage and reloaded desk. Check Tab, Enter, focus, contrast, reduced motion, touch, screen reader announcements and absence of page overflow. Only retain synthetic captures. A Canvas replay cannot close this gate.
