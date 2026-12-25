/**
 * The cars the player can drive and what they cost in pesos earned from runs, cheapest
 * first: MNL 01 is the free starter. They go by their plates, MNL and a number. Listed with
 * their pictures; a car that isn't `ready` is shown but locked. Their models are in
 * car/playerCars.ts and how they drive in physics/handling.ts, under the same ids.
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
  { id: 'hot-hatch', name: 'MNL 01', price: 0, blurb: "A light hot hatch that's easy to drive and quick to turn, a good car for learning the streets of the city.", ready: true, picture: 'models/cars/hot-hatch.png' },
  { id: 'jeepney', name: 'MNL 14', price: 5000, blurb: "A passenger jeepney, long, heavy and slower than the car you start with, but nothing else looks like it.", ready: true, picture: 'models/cars/jeepney.png' },
  { id: 'fb-van', name: 'MNL 13', price: 12000, blurb: "A delivery van with a big box on the back, slow but handier than it looks.", ready: true, picture: 'models/cars/fb-van.png' },
  { id: 'compact-coupe', name: 'MNL 10', price: 24000, blurb: "A rally sedan with all-wheel drive, quick off the line and steady out of a corner.", ready: true, picture: 'models/cars/compact-coupe.png' },
  { id: 'sports-coupe', name: 'MNL 06', price: 45000, blurb: "A light sports coupe with its power in the back wheels, the liveliest one to throw into a turn.", ready: true, picture: 'models/cars/sports-coupe.png' },
  { id: 'muscle-car', name: 'MNL 09', price: 66000, blurb: "A heavy muscle car with a big engine, made for long straights more than tight corners.", ready: true, picture: 'models/cars/muscle-car.png' },
  { id: 'supercar', name: 'MNL 12', price: 92000, blurb: "A low, planted supercar with grip to spare, quick enough to leave most of the city behind.", ready: true, picture: 'models/cars/supercar.png' },
  { id: 'hypercar', name: 'MNL 11', price: 120000, blurb: "The fastest car in the city, with all-wheel drive and the best grip and brakes of them all.", ready: true, picture: 'models/cars/hypercar.png' },
];

export const CAR_IDS = new Set(CARS.map((c) => c.id));

/** The car a link asks for (`?drive=mnl11`, for testing): its number as an id, with or without the leading zero, the dash or the MNL. Anything else as it is (a car's or a cop's own id). */
export function carFromLink(asked: string | null): string | null {
  const number = /^(?:mnl[\s_-]?)?0?(\d{1,2})$/i.exec(asked?.trim() ?? '')?.[1];
  return CARS.find((c) => number && Number(c.name.slice(4)) === Number(number))?.id ?? asked;
}

/** The free car every save owns. */
export const STARTER_CAR = 'hot-hatch';
