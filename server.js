import express from 'express';
import cors from 'cors';

const app = express();
app.use(cors());
app.use(express.json());
const PORT = 5000;

let innertube;

async function getInnertube() {
    if (!innertube) {
        const { Innertube, UniversalCache } =
            await import('youtubei.js');

        innertube = await Innertube.create({
            cache: new UniversalCache(false),
            generate_session_locally: false,
            enable_session_cache: true,
            client_type: 'WEB',
            device_category: 'DESKTOP'
        });
    }

    return innertube;
}

function getVideoId(url) {
  url = url.trim();
  if (url.includes('youtu.be/')) return url.split('youtu.be/')[1].split('?')[0].split('&')[0];
  if (url.includes('/shorts/')) return url.split('/shorts/')[1].split('?')[0].split('&')[0].split('/')[0];
  try {
    const urlObj = new URL(url);
    return urlObj.searchParams.get('v');
  } catch { return url; }
}

app.get('/api/info', async (req, res) => {
  try {
    const videoId = getVideoId(req.query.url);
    console.log('Fetching:', videoId);

    const yt = await getInnertube();

    // FIX: Use ANDROID client - it doesn't need decipher
    const info = await yt.getInfo(videoId, {
      client: 'ANDROID'
    });

    const formats = info.streaming_data?.adaptive_formats || [];
    const muxed = info.streaming_data?.formats || [];
    const allFormats = [...formats,...muxed];

    const seen = new Set();
    const videoQualities = [];

    allFormats.forEach(f => {
      if (f.has_video) {
        const label = f.quality_label || (f.height? f.height + 'p' : null);
        if (label &&!seen.has(label)) {
          seen.add(label);
          videoQualities.push({
            itag: f.itag?.toString() || f.id,
            qualityLabel: label,
            height: f.height || 0,
            hasAudio: f.has_audio,
          });
        }
      }
    });

    const audioQualities = allFormats
    .filter(f => f.has_audio &&!f.has_video)
    .map(f => ({
        itag: f.itag?.toString() || f.id,
        quality: `${Math.round((f.bitrate || 128000)/1000)}kbps`,
        bitrate: Math.round((f.bitrate || 128000)/1000)
      }))
    .slice(0, 3);

    res.json({
      title: info.basic_info.title,
      thumbnail: info.basic_info.thumbnail?.[0]?.url,
      author: info.basic_info.author,
      duration: info.basic_info.duration,
      videoQualities: videoQualities.sort((a,b) => b.height - a.height),
      audioQualities
    });

  } catch (err) {
    console.error('INFO ERROR:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/download', async (req, res) => {
  try {
    const videoId = getVideoId(req.query.url);
    const yt = await getInnertube();

    // FIX: ANDROID client here too
    const info = await yt.getInfo(videoId, {
      client: 'ANDROID'
    });

    const title = (info.basic_info.title || 'video').replace(/[^\w\s-]/gi, '').substring(0, 40);
    res.header('Content-Disposition', `attachment; filename="${title}.mp4"`);

    const stream = await info.download({
      type: 'video+audio',
      quality: 'best',
      format: 'mp4',
      client: 'ANDROID' // <-- important
    });

    // Pipe stream
    for await (const chunk of stream) {
      res.write(chunk);
    }
    res.end();

  } catch (err) {
    console.error('DOWNLOAD ERROR:', err);
    console.error(err.stack);
    res.status(500).json({ error: 'Download failed: ' + err.message });
  }
});

app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT} - Using ANDROID client`));