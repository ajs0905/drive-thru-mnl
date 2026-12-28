# Controls and modes

How to play Drive Thru MNL, what there is to do, and the options for testing. Play it at **https://drive-thru-mnl.vercel.app/**, on a desktop or a phone, nothing to install.

Related: [README](../README.md), [ARCHITECTURE.md](ARCHITECTURE.md) (how each part works), [all docs](README.md).

## Controls

| Action | Keyboard | Phone (held sideways) |
| --- | --- | --- |
| Drive | W A S D or the arrow keys (hold the brake to stop, keep holding to reverse) | Steering arrows bottom left, brake and gas bottom right |
| Handbrake and drift | Space (pull it in a turn: the tail steps out, the car slows as it slides, and straightens up when you let go; held going straight it slows the car hard) | Handbrake button above the brake |
| Look back | Hold L | Hold the mirror button above the steering |
| Reset the car | R (also after two seconds stuck upside down) | The round arrow at the top right |
| Map | M | Tap the minimap |
| Tablet: runs, chases, cars and settings | Esc, or its button top right (also when you leave the tab). It pauses the game. In a chase it stays on its lock screen | Its button top right |
| Straight to an app | P for LalaDrop, C for KamoteCam, B for the Showroom (again to put the tablet down), or their icons top right | Their icons top right |
| In the apps | Up and down arrows pick a run in LalaDrop, left and right turn KamoteCam's guide and the Showroom's cars | Tap |

On a phone held upright, the drive turns sideways to fill the screen; the menus stay upright. When the loading bar is full, press any key, click or tap anywhere to start (on a phone, turn it sideways first). On the first drive the tablet opens by itself on How To Play; after that it's one of its apps.

## Free roam

Drive BGC's real streets as they're mapped in OpenStreetMap, with less traffic than the real thing (hence the name, and the question mark). Take the flyovers, drift the circles, find shortcuts.

- **Traffic:** 36 to 64 cars around you, by quality tier. They follow the cars ahead, change lanes with the signal on, work their way round the circles, stop at red lights (you don't have to), and steer out of your way when you come at them fast. Hit one and it goes the way it was hit (small cars further than SUVs, pickups and vans), its driver brakes, and it gets back in line once it settles. Lean on one and you can push it out of the way.
- **Marks and sparks:** drifting, hard braking and spinning the wheels leave tire marks and smoke (not on a wet road), scraping a wall or another car throws sparks, and a wall keeps the scratch for a while. Shifting up at full gas makes the exhaust of the sportier cars pop. Reduce flashing in Settings turns that pop off.
- **Things you can hit:** cones, drums and barricades at the edge of the map go flying; the concrete barriers don't move. Street lights, traffic lights, signs, planters, bins and hydrants can be knocked over, waiting sheds and kiosks smashed through. Parked cars have only their handbrake on, so they slide, turn and rock when you hit them, and you can push one out of the way; they go back to their spots once you look away. A hit into a parked or traffic car's side shoves it away, and you keep about half your speed; only a really fast one, square into its doors (about 100 km/h), rolls it over; a rolled traffic car lies there until you're far off.
- **Edge of the map:** the playable area ends at construction hoarding and roadblocks; the city past it is scenery.

## Cargo runs

Twelve runs between curbside loading bays and landmarks, six packages and six food orders, picked in LalaDrop on the tablet (each shows its route on the map, pay, distance and target time first). Drive there puts you at the pickup and the countdown starts.

- **Courier runs:** parcels, documents, store stock, phones and laptops, and all the food orders.
- **Vault runs:** sealed cash boxes and framed paintings. They pay more, and the cargo minds rough driving 1.5 times as much.
- **How a run goes:** start from the pickup bay when the countdown ends, then follow the GPS route on the minimap and the full map to the drop-off and stop in its bay. Checkpoints every 400 m along the route; leave it for long and the route is planned again from where you are.
- **Cargo integrity:** starts at 100%. Crashes cost the most (by how hard you hit); hard braking from above about 65 km/h and drifting above about 43 km/h cost a little. Normal cornering and firm braking are free.
- **Pay:** the base and distance fee and a bonus for integrity, less 12% VAT and 5% withholding tax, paid into your peso wallet. Over twice the target time, or cargo destroyed, and the run fails.
- **Ending a run early:** the X on the run's strip. The game waits while it asks. Abandon on the tablet does the same.
- **Best times** are kept per run, in your browser.

## Kamote Mode

Patrol cars cruise the streets around you and a few more wait parked on side streets, lights off. The ones near you show on the minimap and the full map as gray arrows; the ones with their lights on flash, wherever they are. Break the rules where one can see you (a red light, counterflow, over 80 km/h, rolling a stop sign, wrecking street furniture, driving into traffic or a parked car, hitting a cop car) and the chase is on. You can also start one from KamoteCam on the tablet: Go live puts a patrol car right behind you. KamoteCam also has the rules, the way to the nearest parking deck, and your last chases.

- **Alert levels:** the violations the cops see, and time in their sight, slowly raise the alert level, 1 to 4 (the four bars on the bar at the top: the levels reached are full, and the next one fills as you get closer to it); the same violation again soon after adds nothing more. Each level brings more cops, up to 5, 8, 10 and 13 at levels 1 to 4 (with any graphics setting), not counting a roadblock still waiting ahead. Patrol Sedans chase you at levels 1 and 2, with up to 3 and 5 after you, and at level 2 up to 3 of those 5 are EV Hatchbacks, a little quicker and easier to wreck; at level 3 it's 6 Highway Sedans, quicker and tougher, with a Light SUV that rams you head on, and at level 4 it's 8 with a Heavy SUV. The rest are patrols that spot you, cops out of side streets and, with hardly anyone after you, one of the cars of a roadblock you got past. Level 5 is the manhunt, below. The old cars keep chasing until the new ones reach you. They surround you instead of queueing up: one right behind, from level 3 one at each side where the road has room (one at a rear corner at level 2, none at 1) and up to two ahead, and the ones in the play that's on. Each keeps its job for a while instead of swapping. The rest follow the way you drove in staggered rows well back, and move up when a closer one drops out. Ones left far behind drop out, with backup coming a few seconds later. A cop that drops out never just disappears: it turns its lights off and drives away. Some come back in with their lights on if they see you again, and disabling one on its way out still counts.
- **Tactics:** the cops work together, one play at a time (one set up out of sight ahead goes on beside it). Between plays they follow and keep their distance, nobody touches you. Then a few of them get into place, hold it for a moment (your warning: 1.5 s at level 1, 0.6 at level 5), and go. After a hit at levels 1 and 2, they leave you alone until you're driving again, and 4 to 5 seconds more. **From level 3 on they go straight for a box instead**, about a second after the hit at 3 and 4 and right away in the manhunt, with no more knocks for the next 3 to 5 seconds. Every play has a way out:
  - **Bump** (level 1 on): one closes right up behind and shoves you forward. Pull away or change lanes.
  - **PIT** (2 on): one sits at your rear corner, pulls up beside your rear wheel, then leans on it to push your tail out. A tap only nudges you. It has to keep leaning for more than half a second before your tail goes, sooner at higher levels, for a heavier cop and the faster it drives into you. Steer away from it to hold it off, or get clear: the push fades as soon as you're apart. Once you're sliding, steer into the slide and you catch it.
  - **Lean** (2 on) at your door toward the curb, and from level 3 from **both doors** at once. Brake.
  - **Brake check** (2 on): one gets in front and stops dead. At level 2 it sits there first as a warning. From level 3 there's none, only its brake lights. At level 4 a box follows, and in the manhunt two of them brake side by side. Go round it.
  - **Box** (3 on): ahead, behind and beside you, slowing you down and mostly to a full stop, with the one behind pushing. A building right beside you counts as one side of it, so they can pin you against it. At level 3 the side with more road stays open. At level 4 it shuts about a second after they close in. In the manhunt it's shut all round, with up to six cops. Get out before it shuts, or shove the lightest car.
  - **Rolling block** (4 on): two side by side ahead on your front bumper and one behind, slowing you down, mostly to a full stop. Take a side street or the gap at the edge.
  - **Side streets** (3 on): one waits on a street ahead, lights off, and charges out as you arrive; from level 4 sometimes one from each side. Brake.

  Between plays, from level 3 on, a cop surges past you on a long straight to get in front (one at a time, and it can't hit you while it's at it), and the ones beside you pull up level with your nose before a junction or with traffic in your way, to shut the lane round it.

  Stop, or nearly, and they close the ring round you, and from level 2 the nearest push in to keep you there. From level 3 on they start sooner: under about 22 km/h at 3, 27 at 4 and 32 in the manhunt. Cops follow your road round its bends, pull out to pass you, brake for corners in time, and cut across plazas and lots.
- **Pace:** how fast the cops are goes by the car you drive: a little quicker than it at level 1, about a quarter quicker at 4, in the slowest car as in the fastest, the Highway Sedans the most. Far behind they get more: a little at levels 1 and 2, gone well before they reach you, and a lot more from level 3 on, lasting until they're close: they pull harder, take the bends faster, and at speed pull harder still. A cop still catching up doesn't hit you. **Traffic is your way out:** a cop that crashes into something near you gets no more of it for 2 seconds (less the further back it is, down to 0.6), then it builds up again. From level 3 they also hold corners better than their cars normally would. At low levels they notice you braking or speeding up a moment late. They see traffic, parked cars, wrecks and roadblock pieces about 3 seconds ahead and change lanes round them in time, like a good driver, and brake when there's no way past. Cut one off late, or leave it no lane, and it still crashes. Stuck, they back up and come at it again within a second or two. One coming at you turns round in time to be going your way as you pass; with no time for that, it gets out of your way first instead of stopping across your nose. Cops at your doors or going ahead cut through other streets to where you'll be when they can make it. From level 3 on, disabling cops buys you a moment: no backup comes for 12 s (9 at level 4, 6 in the manhunt), then two or three come together. Backup comes in close, already driving from level 3 on, but never in plain view: round a corner behind you, on the road ahead, or out of a side street (the same goes for ambushers and roadblocks). Turn back on them at speed and the ones behind run on past, braking, before they spin round. Backing up doesn't fool them: the cops trying to get ahead go for where you're backing to. A cop stuck, lost or trailing far behind without gaining drops out, and one placed nearer takes over.
- **Ambushes:** at levels 3 and 4, SUVs (light ones at 3, heavy ones at 4) come at you head on, already rolling, down the road you're on: from close ahead when something hides them, else from far enough down it to be hard to make out, one at a time, under AMBUSH AHEAD. They pick their line about a second before they reach you and can't correct it after that, so swerve late. Once past you it drives away, and turns round to chase you only when hardly anyone else is (0 or 1 cops near you; the manhunt's Armored Truck never does). Roadblocks and ambushes are always on your side of a divided road, and from level 3 a roadblock closes the whole of it, mostly with cars, the median and the other side included, so there's no driving round it.
- **Roadblocks:** they start at level 2, a small one every minute or so: two Patrol Sedans to one side and the rest of the road open. From level 3 every 36 s or so, and at level 4 every 18, cop cars park across the road ahead of you, out of sight, lights on: mostly 3 or more at level 3, about 4 at 4 and 5 (up to 7 with both sides of a divided road), end to end or turned a little, by how wide the road is. Barricades close only what's too narrow for a car. There's always a **weak side**, a lane with nothing but barricades (in a wall of cars alone, its lightest car), and a line of cones leads toward it: a gate, two pairs with a lane between, a row to one side, a zigzag or a slant at level 3; from level 4 also walls, a V, staggered and double rows, one with a cop waiting behind the weak side, and one that rolls shut as you come. Some have a car across the side street before them, and at level 4 a line of cops may close in behind you. They're the level's cop cars or SUVs; the sedans can be shoved aside, the Heavy SUVs can't. Get past and they stay where they are. Cops chasing you get through a roadblock only where there's a gap their car fits (one you smashed open, say), lining up for it; with none they stop short of it. There's one roadblock at a time; one of its cars comes after you only when you have 0 or 1 cops near you.
- **The manhunt (level 5):** at level 4, once a chase has gone on for 20 minutes and you've disabled 8 cops in it, every unit there is comes after you (nothing at the top warns you: the level and its bars turn into MANHUNT once it starts). Up to 16 cops: 10 chasers that corner like the sedans, too heavy to shove (Heavy SUVs, and up to 2 of them all black Ram Pickups), and the **Armored Truck**, black with blue lights all round its roof, coming at you head on every 35 to 40 s under RAMMER AHEAD. Swerve. If you meet it nose to nose (or near it) at 60 km/h or more between you, whether it's charging or driving off after it missed, your car is **totaled** (the faster, the less of the two noses it takes; not in the few seconds after another cop's hit): the crash plays in slow motion, and the chase is over at the same fine as a bust, ₱25,000. If it only glances off, or catches your side, you spin and drive on, and it drives away; another comes later. Boxes here shut all round, so don't let one form. Get away and it pays ₱15,000 on top.
- **Big hits:** in a chase, a hard crash into something from the side can roll your car, and a hit into a cop's side at a fair speed can roll it, square or at an angle (from about 50 km/h into its doors, more the shallower the angle and the heavier the cop), even one bracing for a move (flipped over or stuck leaning, it's disabled in a moment; cops also take less to wreck). Into its rear corner from beside it, you turn it round. Head on, you both stop, and a heavy SUV throws you back a little. Hitting a cop counts as a violation only when your car actually hits theirs, not when they ram you or you just pass close by. Flipped, your car is put back on its wheels after a moment. Traffic pulls over for cop cars with their lights on.
- **Lights:** in a chase a cop's headlights and tail lights flash in time with its light bar, the left side and then the right, with a short white flash from the reverse lights. They only get brighter than usual, so the road stays lit at night, and a cop that brakes shows steady brake lights. The Patrol Sedan, the EV Hatchback and the Light SUV flash red and blue. The Highway Sedan, the Heavy SUV, the Ram Pickup and the Armored Truck have smoked light bars, all black until they flash blue, with more blue ones in the grille, the bumper and the rear window (on the pickup's roll bar, and round the truck's roof).
- **Disabling cops:** cop cars take damage from crashes: hitting you, especially when you hit their side, other cops, traffic and walls. They're lighter when you hit them while they're just driving, and heavier when they're coming for you. They smoke as they get damaged; wrecked, or left on their side or roof (or stuck leaning on a wall) for a moment, a cop is out of the chase: thick smoke, every light off, and UNIT DISABLED. A hard hit into a cop's side at speed can take it out in one go. At levels 1 and 2 the next cop to replace one takes a while to come, and doesn't always; from level 3 on they're replaced two or three at a time. Each one adds ₱120 to your payout if you get away.
- **The radio:** the cop that sees you calls in where you are and which way you're heading every few seconds, and the rest head there, so they close in from all around a moment behind. A patrol or parked cop that spots you mid-chase joins in.
- **Busted:** stop with a cop right beside you and the BUSTED bar fills in about 6 s, in 4 with three cops round you. Shut in on three sides (a wall counts) it's faster still from level 3 on: about 3.3 s, 2.9 at level 4 and 2.4 in the manhunt. Still rolling under 10 km/h it fills slower, so a slow car has time to get away; get going again and it drains, slowly at first. Full, and you're fined by the alert level: ₱500, ₱1,200, ₱2,500, ₱4,500 or ₱25,000 (the wallet doesn't go below zero).
- **Getting away:** out of every cop's sight, the EVADE bar fills (slower with a cop within 100 m). Then they head on down the road you were on, as far as you'd have got at your speed, and search round there, mostly the way you were going and the side streets off it, further out the longer they don't find you (the orange ring on the minimap is where they last saw you), while the COOLDOWN bar fills, longer at higher levels and faster outside the ring. Seen again, both empty. COOLDOWN full, and you get away with a payout for the chase's time, level, violations and the cop cars you disabled.
- **Hiding:** five car parks have decks you can drive up into, each with two entrances off the street: Market! Market!, One Parkade, Two Parkade, Three Parkade and the North building. Near the top of each are two hiding bays, two stalls wide. They show while it helps to hide, during the COOLDOWN and while LAY LOW is on: glowing green, and as green diamonds on the minimap and the big map with their floor (P3, P4), the nearest one pointed to from the minimap's edge. Stop in one and your lights go off, the COOLDOWN bar fills 3 times as fast and LAY LOW drains 3 times as fast. If a cop sees you drive in, that building's bays go dark for the rest of the chase and the cops follow you up the ramps. Cops outside can't see into the covered floors, only onto the open top deck. Under the decks the camera comes in close and low. The light posts, the signs by the ramps and the boom gates' arms can be knocked over (property damage, like the street furniture).
- **After a cargo run:** the cops leave you alone during a run, but violations count. The bar at the top counts them (Violations 4/6). Deliver with 6 or more and the cops are alerted near the drop-off: drive clean until the LAY LOW bar runs out, 30 seconds at 6 and 5 more for each one past that, up to 90 (speeding now goes by the posted limits). A run you fail never alerts them, so you can try again at once. A violation a cop sees starts a chase; one they don't adds time.
- No cargo runs or teleports during a chase or while the cops are alerted.

## Cars

Eight cars, named after their plates. MNL 01, a hot hatch, is yours from the start: light, quick to answer and easy to drive, though not fast. Save up for the others in the Showroom on the tablet:

| Car | Price | What it is | Drive | Top speed |
| --- | --- | --- | --- | --- |
| MNL 01 | Free | Hot hatch | Front | 121 km/h |
| MNL 14 | ₱5,000 | Jeepney: long, heavy, slow to turn, leans in the corners, slower than MNL 01 | Rear | 105 km/h |
| MNL 13 | ₱12,000 | Delivery van, slow and leaning, but handier than it looks | Rear | 110 km/h |
| MNL 10 | ₱24,000 | Rally sedan, quick off the line, grips and pulls hard out of a corner | All | 145 km/h |
| MNL 06 | ₱45,000 | Light sports coupe, the playful one: the longest, deepest handbrake slides | Rear | 152 km/h |
| MNL 09 | ₱66,000 | Muscle car, strong on the straights, heavy in the turns, its tail steps out a little on the gas | Rear | 166 km/h |
| MNL 12 | ₱92,000 | Supercar, low and planted: sharp to turn, short slides | Rear | 180 km/h |
| MNL 11 | ₱120,000 | The fastest, with the best grip and brakes, and the shortest slides | All | 194 km/h |

Buying a car makes it the one you drive; DRIVE switches back to one you own. Picking a car mid-drive swaps it in where you are. A save from before these cars keeps what it had: the Hot Hatch is now MNL 01, the Compact Coupe MNL 10 and the Supercar MNL 12. The Sedan before them is gone from the lineup: it drives MNL 01, with the wallet and everything else kept.

## Saves

Pesos, cars, best times and settings are saved in your browser (one local storage key), and read back through a validator: an old, damaged or hand-edited save can't break the game, it just falls back to defaults for what doesn't make sense. Nothing is sent to a server.

## Graphics quality

Settings (on the main menu and on the tablet) has three presets, and a row for each thing they change if you want to mix your own (the preset then says Custom). The game picks one on the first visit: Low on touch screens, Medium on machines with 4 GB of memory or 4 CPU cores or fewer, High otherwise. Your choice is remembered.

| | Low (phones) | Medium (most) | High (fast GPU) |
| --- | --- | --- | --- |
| Shadows | Off | Soft | Sharp |
| Trees | Simple | Full | Full |
| Traffic | 36 cars | 48 cars | 64 cars |
| Speed blur | Off | On | On |
| Rain | Lighter, puddles show the sky | Full, puddles show the street | Full, puddles show the street |
| Cop cars drawn in full detail up to | 30 m | 50 m | 60 m |
| Resolution | 60 to 100% | 75 to 125% | 100 to 125% |

The resolution moves within its range with the frame rate. Traffic and the cop cars' detail come with the preset and don't have a row; there are as many cops on every setting. The Display tab has "Time of day" (Auto goes from day to sunset to night as you drive, about 16 minutes for a full round; Day, Sunset and Night hold it there), "Dark mode" for the tablet's apps and "Show FPS" (frame rate, draw calls and triangles while driving). On a device set to reduce motion, police light bars, headlights and tail lights glow steady instead of flashing, there's no lightning, and the car doesn't blink after a reset.

Every 12 to 15 minutes of driving it rains for 2 or 3 minutes, at any time of day and sometimes hard, with lightning now and then. It's only looks: a wet road grips like a dry one. The parking buildings are dry inside, but not on the top deck.

## Options for testing

Added to the address, for development and bug reports:

| Option | What it does |
| --- | --- |
| `?q=low`, `?q=medium`, `?q=high` | Force a quality tier |
| `?debug` | Frame rate, draw calls, triangles and build time, on the menu too. While driving, every Kamote Mode traffic violation pops up as it happens, seen by a cop or not. The minimap shows every cop car near you, with its route (light blue), where it's steering for (a yellow line and dot) and what it's doing (its spot round you and its move) |
| `?nitro`, `?nitro=2`, `?nitro=3` | Nitro at its first, second or third level (3, 4 or 5 seconds, each stronger), on every car but MNL 13 and MNL 14. Hold Shift, or on a phone slide your thumb from the gas up to the nitro button, from 40 km/h. The tank is the speedometer's edge: one of its three parts has to be full to start, and it fills back up as you drive. It does nothing while braking or in a drift, and not with `?oldphysics` |
| `?view=map` | Free camera map view, the one map QA's links open |
| `?cam=x,y,z,tx,ty,tz` | Put the camera at a spot looking at another (three.js coordinates); include it with bug screenshots |
| `?time=day`, `?time=sunset`, `?time=night` | Hold a time of day, whatever the setting says |
| `?rain`, `?rain=heavy`, `?rain=coming` | Rain from the start (a shower or a downpour), or with the clouds still on their way. It doesn't stop |
| `?render=always` | Draw every frame, even when nothing changes |
| `?hills=0.5`, `?hills=0` | Half the hills, or flat ground (drawing and driving) |
| `?at=c5` | Start on the service road above C5, by SM Aura, 120 m before the road works you can jump down from |
| `?drive=mnl12` | Drive another car than the one picked, for testing (owned or not, nothing is bought), by its number: `mnl01`, `mnl06`, `mnl09`, `mnl10`, `mnl11`, `mnl12`, `mnl13` or `mnl14` (their ids, like `supercar`, work too), or a Kamote Mode cop car: `patrol-sedan`, `patrol-hatch`, `highway-sedan`, `light-suv`, `heavy-suv`, `ram-pickup` or `armored-truck` |
| `?chase` | Start a Kamote Mode chase a moment after driving starts (as Go live in KamoteCam does): a patrol car comes after you from behind. `?chase=5` starts at that alert level (the manhunt without the 20 minutes) |
| `?oldphysics` | Every car on the old physics (the ray-cast vehicle, and plain boxes for traffic and parked cars, with the cops' old hits) instead of the new car model, to compare for a round; a cop driven with `?drive=` always uses the old one |
| `?lab` | The test track for the new car physics instead of the game: pick a car, 60 or 120 Hz, the drive layout, a setup and a few sliders, then drive the straight, skidpads, slalom, drift lot, curbs, ramp, wall, parked cars, traffic and props, or call a cop in for a head-on, a PIT or a lean in |
| `?cops` | Park the seven cop cars in a row behind the start, light bars on; drive about 60 m away to see them switch to their lighter far models |
