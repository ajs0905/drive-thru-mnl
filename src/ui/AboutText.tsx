/** What How it's built says, on the main menu's page and in the tablet's About app. */
import { cityCounts } from './drive';

const REPO_URL = 'https://github.com/ajs0905/drive-thru-mnl';

export function AboutText() {
  return (
    <>
      <p>Every street, building and flyover here comes from OpenStreetMap.</p>
      <p>A pipeline turns the map data into a city you can drive. It fills in missing building heights, lifts the flyovers, paves the junctions and puts up the signs.</p>
      <p>
        <b>BGC, Taguig. {cityCounts()}.</b>
      </p>
      <p>
        Source code:{' '}
        <a href={REPO_URL} target="_blank" rel="noreferrer">
          github.com/ajs0905/drive-thru-mnl
        </a>
      </p>
    </>
  );
}
