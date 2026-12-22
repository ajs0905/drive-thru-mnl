/**
 * `?oldphysics`: the player's car and the cops on the old ray-cast vehicle (car/vehicle.ts), and traffic on its old boxes (trafficBodies.ts),
 * instead of the new car model (physics/), to compare for a round. Read once, at load.
 */
export const OLD_PHYSICS = typeof location !== 'undefined' && new URLSearchParams(location.search).has('oldphysics');
