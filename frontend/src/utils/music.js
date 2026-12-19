export const clock = time => Number.isFinite(time)
  ? Math.floor(time / 60) + ':' + String(Math.floor(time % 60)).padStart(2, '0') : '0:00';
export const unique = tracks => [...new Map(tracks.map(track => [track._id, track])).values()];
export const count = n => n + (n === 1 ? ' track' : ' tracks');

export function catalogGroups(chart, releases, daily) {
  const groups = new Map();
  for (const track of unique([...chart, ...releases, ...daily])) {
    const name = track.genre?.trim();
    if (!name) continue;
    const id = encodeURIComponent(name.toLowerCase());
    if (!groups.has(id)) groups.set(id, { id, name, tracks: [] });
    groups.get(id).tracks.push(track);
  }
  const genres = [...groups.values()].sort((a, b) => b.tracks.length - a.tracks.length);
  const mixes = [];
  function add(id, name, songs) {
    if (!songs.length) return;
    const artists = [...new Set(songs.map(track => track.artist))];
    const summary = artists.length + (artists.length === 1 ? ' artist' : ' artists');
    const artistNames = artists.slice(0, 3).join(', ');
    const description = id === 'chart' ? summary + ' · iTunes previews' :
      count(songs.length) + ' · ' + (artistNames.length > 40 ? summary : artistNames + (artists.length > 3 ? ' and more' : ''));
    mixes.push({ id, name, songs, description, cover: songs[0] });
  }
  add('daily', 'Daily Mix', daily);
  add('chart', 'Top ' + chart.length, chart);
  add('latest', 'New releases', releases);
  for (const { id, name, tracks } of genres) {
    if (mixes.length >= 3) break;
    if (tracks.length >= 2 && tracks.length < chart.length + releases.length) {
      add('genre-' + id, name + ' Mix', tracks);
    }
  }
  return { genres, mixes };
}

// Playlists saved by the original app contain iTunes IDs without a preview flag.
export function storedTracks(songs = []) {
  return songs.filter(s => s?.audioUrl && s._id && !String(s._id).startsWith('session-'))
    .map(s => /^\d+$/.test(s._id) ? { ...s, _id: String(s._id), preview: true } : s);
}
