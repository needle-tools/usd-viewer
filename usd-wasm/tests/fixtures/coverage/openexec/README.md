# OpenExec

Open **Examples → Needle USD Test Assets → OpenExec**. Scrub the timeline, then open **Files** to follow the connections.

| Scene | What to look for |
| --- | --- |
| [Signal Rail](signal-rail.usda) | At frame 24 the carriage reaches the coral stop. Follow its translation through the relay to the one attribute with time samples. |
| [Tide Dial](tide-dial.usda) | At frame 12 the needle points left. The controller takes a rotation in degrees and computes the matrix consumed by the hand. |
| [Desk Lamp](desk-lamp.usda) | The elbow travels with the upright while the boom turns independently. The parent space carries the motion and the parent default space establishes the rest offset. |
| [Beacon](beacon.usda) | The console drives the color and intensity of a sphere light. At frame 24 the lens is lit in cyan. |
| [Magnetic Transfer](magnetic-transfer.usda) | The two carriers meet at frames 12 and 36. Follow the coral capsule to see which rig the switch selects. |
| [Balance Scale](balance.usda) | The copper weight drops at frame 24 and rises at frame 72. Its mass drives a C++ torque computation connected to the beam’s rotation. |

### Try the inverse

With Magnetic Transfer open, call the accompanying [JavaScript example](preview-transfer.mjs)
with the USD module and stage. At frame 24 the mint carrier holds the capsule at
X = 2. `await previewTransfer(USD, stage, 24, 1.25)` asks OpenExec which input
would place the capsule at X = 1.25. The result names the mint drive and returns
the matrix from a forward evaluation of that edit. Try frame 0 to get the amber
drive. Both previews leave the authored animation intact.

The catalog cards show the authored rest pose in native Storm. The moving parts have rest values so a reader can display each model before evaluating its connections.
