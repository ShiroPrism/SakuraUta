const fetchJson = async (word) => {
  const res = await fetch(`http://localhost:3001/api/search?word=${encodeURIComponent(word)}`);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
};

const payload = await fetchJson('あからさま');

const hitSummaries = payload.results.slice(0, 30).map((song) => {
  const lines = song.hits.map((hit) => {
    const matchedTokens = hit.tokens
      .filter((token) => token.matched)
      .map((token) => ({
        surface: token.surface,
        base: token.base,
        pos: token.pos,
        reading: token.reading
      }));

    return {
      time: hit.time,
      rawText: hit.rawText,
      matchedTokens
    };
  });

  return {
    songId: song.songId,
    lineCount: song.hits.length,
    lines
  };
});

console.log(
  JSON.stringify(
    {
      query: payload.query,
      resultSongCount: payload.results.length,
      resultPreview: hitSummaries
    },
    null,
    2
  )
);
