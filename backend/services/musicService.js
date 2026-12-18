// Apple supplies previews only. The storefront and provider parameters live on the API.
const country = (process.env.ITUNES_COUNTRY || 'US').trim().toUpperCase();
if (!/^[A-Z]{2}$/.test(country)) throw new Error('ITUNES_COUNTRY must be a two-letter country code.');

async function read(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw new Error('iTunes returned HTTP ' + response.status);
  return response.json();
}

function preview({ id, title, artist, album, genre, image, audioUrl, trackUrl, seconds }) {
  if (!id || !title || !artist || !audioUrl?.startsWith('https://') || !image?.startsWith('https://')) return null;
  return {
    _id: String(id), title, artist, album, genre, preview: true,
    coverUrl: image.replace(/\d+x\d+bb(?=\.)/, '600x600bb'), audioUrl, trackUrl,
    ...(Number.isFinite(seconds) && seconds > 0 && { duration: Math.round(seconds) }),
  };
}
function fromSearch(t) {
  return preview({
    id: t.trackId, title: t.trackName, artist: t.artistName, album: t.collectionName,
    genre: t.primaryGenreName, image: t.artworkUrl100, audioUrl: t.previewUrl, trackUrl: t.trackViewUrl,
  });
}
async function searchSongs(query) {
  const params = new URLSearchParams({ term: query, entity: 'song', limit: '12', country });
  const data = await read('https://itunes.apple.com/search?' + params);
  if (!Array.isArray(data.results)) throw new Error('Invalid iTunes search response');
  return data.results.map(fromSearch).filter(Boolean);
}
async function topSongs() {
  const data = await read(`https://itunes.apple.com/${country.toLowerCase()}/rss/topsongs/limit=25/json`);
  const tracks = (data.feed?.entry || []).map(t => {
    const audio = [t.link].flat().find(link => link?.attributes?.['im:assetType'] === 'preview');
    return preview({
      id: t.id?.attributes?.['im:id'], title: t['im:name']?.label, artist: t['im:artist']?.label,
      album: t['im:collection']?.['im:name']?.label, genre: t.category?.attributes?.label,
      image: t['im:image']?.at(-1)?.label, audioUrl: audio?.attributes?.href,
      seconds: Number(audio?.['im:duration']?.label) / 1000, trackUrl: t.id?.label,
    });
  }).filter(Boolean);
  if (!tracks.length) throw new Error('No playable iTunes chart entries');
  return tracks;
}

module.exports = { country, searchSongs, topSongs };
