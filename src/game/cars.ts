/**
 * The cars the player can drive and what they cost in pesos earned from runs. The Hot Hatch
 * is the free starter. The others are pre-tuned (no upgrades or paint), listed with their
 * pictures; a car that isn't `ready` is shown but locked. Their models and handling are in
 * car/playerCars.ts, under the same ids.
 */
export interface CarDef {
  id: string;
  name: string;
  price: number;
  /** One sentence on what it's like. */
  blurb: string;
  /** Its model and tuning are in the game. */
  ready: boolean;
  /** Its picture for the tablet's home screen, drawn from its model by tools/car-thumbs.ts (under public/). */
  picture: string;
}

export const CARS: CarDef[] = [
  { id: 'hot-hatch', name: 'Hot Hatch', price: 0, blurb: "A light, nimble hatchback that's easy to drive and quick to turn, a good car for learning the streets of the city.", ready: true, picture: 'models/cars/hot-hatch.png' },
  { id: 'compact-coupe', name: 'Compact Coupe', price: 20000, blurb: 'A quicker coupe with its power in the back wheels, fast on the straights but ready to swing its tail out if you floor it in a turn.', ready: true, picture: 'models/cars/compact-coupe.png' },
  { id: 'supercar', name: 'Supercar', price: 50000, blurb: 'The fastest car in the city, low and planted with grip to spare, quick enough to stay ahead of the fastest cops.', ready: true, picture: 'models/cars/supercar.png' },
];

export const CAR_IDS = new Set(CARS.map((c) => c.id));

/** The free car every save owns. */
export const STARTER_CAR = 'hot-hatch';
