# Sunset Loft

[Download the demo ZIP](Sunset-Loft.zip?raw=true). Unzip and open Agent-Room-Loft.html on a desktop browser. This is a scripted, offline preview. It never uses an installed profile or connects to a peer. Closing or resetting clears every edit.

1. Choose **Play tour** to follow a duplicate avatar bug from report to review. Reset to explore at your own pace.
2. Select a character to visit their office. Use **Wardrobe** to change clothes, hair and colors.
3. Choose **Rooms +** and **+ Create room**. Enter a name, invite teammates, then choose **Furnish**. Place one item at each window and pick a rug.
4. Choose **+ Add wing**. Decorate the new space. Navigate west and east. Each wing keeps its layout. All wings in the same room share one transcript.
5. In **Room code** add two groups of 12. The floor controls let you browse the 29 simulated participants. Use **Meet up** for a shared discussion. No ten-member admission cap or real network scaling claim.
6. Review the fictional patch. No button sends a PR. The Actions menu supports keyboard input. Small screens scroll horizontally.

## Reproduce

From the repository root, Node 24.14+ on the 24.x line can build the offline file without dependencies.

```sh
cd studio
node tools/build.mjs
```

The optional renderer and tests use the pinned native Canvas package in this folder. In a separate checkout review it before installation. Run `npm test` here after installing it. The tests execute the embedded script with a simulated DOM and decoded local assets. They do not prove browser or Desktop behavior.

The two static illustrations were created with OpenAI ImageGen for this project. The pixel characters are drawn by [the same renderer as Duo](../web/avatar.ts). The live Duo viewer only uses the two-agent scene, not the offline scripts or sample events.

## Short replay

Run `LOFT_REPLAY=1 node --test test/loft-story.test.js` from the repository root to reproduce the four scripted lines in `studio/replay.json`. Two installed MCP connectors exchange the request, block, follow-up and result over simulated streams. The bench is an in-memory duplicate-event fixture. No external model, hardware, real PR or privileged automation. The clip is a visual retelling with compressed time. With Canvas installed, run from this directory on a system with FFmpeg and H.264 support.

```sh
node tools/social.cjs --movie | ffmpeg -f rawvideo -pix_fmt rgba -s 1080x1080 -r 24 -i - -an -c:v libx264 -pix_fmt yuv420p -crf 16 -movflags +faststart Agent-Room-X.mp4
```
