# 0040. A handbrake that drags the tires instead of locking them

**Status:** Accepted, 2026-12-26. Changes the handbrake of [0036](0036-own-car-model.md) for the player's cars.

## Context

On the handbrake the cars glided sideways for too long, as on ice. The handbrake locked the rear wheels, and a locked wheel only slides the way it's already going: it has next to no grip sideways, whatever each car's own numbers said.

## Decision

For the player's cars (`Handling.handbrake`, `DRAG_BRAKE` in `physics/car.ts`), the handbrake:

- **keeps 40 to 52% of the rear's sideways grip** (`bite`), so the car holds an arc;
- **kicks the tail out at once** when it's pulled into a turn (`kick`), so it doesn't take a long pull to start a slide;
- **slows the car** along the tires and a little more on top (`drag`), with the clutch in;
- **damps the turning**, more with the steering let go, so the tail stops coming round;
- **lets go cleanly**: the grip is back within about a fifth of a second (`back`) and the car is pulled straight for a moment.

The brake pedal no longer spins them either (`STRAIGHT_BRAKES`): past 8 degrees of slide on the brakes they're turned back, so braking hard in a turn slows the car instead of throwing it round. And a car that slides backwards brakes first; it only starts to reverse once it's nearly stopped.

The cops keep the old brakes and handbrake: their U-turns are tuned on them.

Since 2026-12-30 it also turns the way the car goes, not only its nose (`CARVE`): the nose came round but the car slid on straight ahead, and pulling the handbrake turned it less than not pulling it.

## Consequences

- Held for a second at 70 to 110 km/h, over the eight cars: 35 to 47 km/h lost (23 to 34 before), and straight again 0.2 to 0.5 s after letting go (0.5 to 1.3 before).
- The cars keep their characters: MNL 06 slides the deepest, MNL 11 and 12 the least.
- The gas no longer holds a slide going. That stays for a drift mode.
