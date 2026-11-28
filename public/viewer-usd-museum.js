import { usdMuseumExhibits, usdMuseumRevision, usdMuseumWings } from './data/usd-museum.js';

export const usdMuseumSource = 'https://github.com/beersandrew/usd-museum';
const raw = `https://raw.githubusercontent.com/beersandrew/usd-museum/${usdMuseumRevision}/`;
const source = `${usdMuseumSource}/blob/${usdMuseumRevision}/`;
const encodePath = path => path.split('/').map(encodeURIComponent).join('/');

function makeCard({path, title, thumbnail}, meta, initialCamera) {
  const encodedPath = encodePath(path);
  return {
    name: title,
    meta,
    search: `${meta} ${path}`,
    source: source + encodedPath,
    url: raw + encodedPath,
    initialCamera,
    ...(initialCamera ? {lighting: 'usdview'} : {}),
    ...(thumbnail ? {thumbnail: raw + encodePath(thumbnail)} : {icon: 'mesh'}),
  };
}

export const usdMuseumWingCards = usdMuseumWings.map(({name, tour, thumbnail}) => {
  const title = name[0].toUpperCase() + name.slice(1);
  const cards = usdMuseumExhibits.filter(exhibit => exhibit.path.startsWith(name + '/'))
    .map(exhibit => makeCard(exhibit, title));
  if (tour) cards.unshift(makeCard({path: tour, title: `${title} Tour`, thumbnail}, title, `/${name}/cameras/tour_cam`));
  return {id: `usd-museum:${name}`, title, cards};
});

export const usdMuseumCards = [
  makeCard({path: 'tour.usda', title: 'Full Museum Tour', thumbnail: 'thumbnail.jpg'},
    'USD Museum', '/museum/cameras/tour_cam'),
  ...usdMuseumWingCards.flatMap(wing => wing.cards),
];

const museumAssets = new Map(usdMuseumCards.map(card => [card.url, card]));
export function usdMuseumAssetForUrl(url) {
  return museumAssets.get(url);
}
