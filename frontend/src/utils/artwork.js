// Resize only the unsigned square thumbnails used by Apple's search and chart feeds.
export function artworkUrl(url, size) {
  if (![100, 300].includes(size) || !/^https:\/\/is\d+(-ssl)?\.mzstatic\.com\//i.test(url)) return url;
  return url.replace(/\/600x600bb\.(png|jpg|jpeg)$/i, '/' + size + 'x' + size + 'bb.$1');
}
