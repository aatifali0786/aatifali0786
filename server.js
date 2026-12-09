
import express from 'express';
import cors from 'cors';
import youtubedl from 'youtube-dl-exec';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';

const app = express();

app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 5000;

function getVideoId(input) {
    try {
        const url = new URL(input);

        let id = null;

        if (url.hostname === 'youtu.be') {
            id = url.pathname.split('/')[1];
        } else if (
            ['youtube.com', 'www.youtube.com',
             'm.youtube.com', 'music.youtube.com']
                .includes(url.hostname)
        ) {
            if (url.pathname === '/watch') {
                id = url.searchParams.get('v');
            } else if (
                url.pathname.startsWith('/shorts/') ||
                url.pathname.startsWith('/embed/') ||
                url.pathname.startsWith('/live/')
            ) {
                id = url.pathname.split('/')[2];
            }
        }

        return id && /^[a-zA-Z0-9_-]{11}$/.test(id)
            ? id
            : null;

    } catch {
        return null;
    }
}

function getYouTubeUrl(input) {
    const id = getVideoId(input);

    if (!id) {
        throw new Error('Invalid YouTube URL');
    }

    return `https://www.youtube.com/watch?v=${id}`;
}

// Fetch video information
app.get('/api/info', async (req, res) => {
    try {
        const videoUrl = getYouTubeUrl(req.query.url);

        console.log('Fetching video information:', videoUrl);

        const info = await youtubedl(videoUrl, {
            dumpSingleJson: true,
            noWarnings: true,
            noPlaylist: true,
            noCallHome: true
        });

        const formats = info.formats || [];

        const videoMap = new Map();

        formats.forEach(format => {
            if (
                format.vcodec &&
                format.vcodec !== 'none' &&
                format.height
            ) {
                const label = `${format.height}p`;

                if (!videoMap.has(label)) {
                    videoMap.set(label, {
                        itag: format.format_id,
                        qualityLabel: label,
                        height: format.height,
                        hasAudio: Boolean(
                            format.acodec &&
                            format.acodec !== 'none'
                        )
                    });
                }
            }
        });

        const audioQualities = formats
            .filter(format =>
                format.acodec &&
                format.acodec !== 'none' &&
                (!format.vcodec || format.vcodec === 'none')
            )
            .sort((a, b) => (b.abr || 0) - (a.abr || 0))
            .slice(0, 3)
            .map(format => ({
                itag: format.format_id,
                quality: `${Math.round(format.abr || 128)}kbps`,
                bitrate: Math.round(format.abr || 128)
            }));

        res.json({
            title: info.title,
            thumbnail: info.thumbnail,
            author: info.uploader,
            duration: info.duration,
            videoQualities: [...videoMap.values()]
                .sort((a, b) => b.height - a.height),
            audioQualities
        });

    } catch (err) {
        console.error('INFO ERROR:', err.message);

        res.status(500).json({
            error: err.message
        });
    }
});

// Download video
app.get('/api/download', async (req, res) => {
    let tempDir;

    try {
        const videoUrl = getYouTubeUrl(req.query.url);

        const quality = req.query.quality || 'best';

        const allowedQualities = [
            'best', '360', '480', '720', '1080'
        ];

        if (!allowedQualities.includes(quality)) {
            return res.status(400).json({
                error: 'Unsupported video quality'
            });
        }

        const format = quality === 'best'
            ? 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best'
            : `bestvideo[height<=${quality}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${quality}][ext=mp4]/best`;

        tempDir = await fs.promises.mkdtemp(
            path.join(os.tmpdir(), 'youtube-')
        );

        const outputTemplate = path.join(
            tempDir,
            'video.%(ext)s'
        );

        console.log('Downloading:', videoUrl);
        console.log('Quality:', quality);

        const subprocess = youtubedl.exec(videoUrl, {
            format,
            mergeOutputFormat: 'mp4',
            output: outputTemplate,
            noPlaylist: true,
            noWarnings: true,
            noCallHome: true
        });

        let errorOutput = '';

        subprocess.stderr.on('data', chunk => {
            errorOutput += chunk.toString();
        });

        await new Promise((resolve, reject) => {
            subprocess.on('error', reject);

            subprocess.on('close', code => {
                if (code === 0) {
                    resolve();
                } else {
                    reject(new Error(
                        errorOutput || `yt-dlp exited with code ${code}`
                    ));
                }
            });

            req.on('close', () => {
                if (!res.writableEnded) {
                    subprocess.kill('SIGTERM');
                }
            });
        });

        const files = await fs.promises.readdir(tempDir);

        const videoFile = files.find(file =>
            file.startsWith('video.')
        );

        if (!videoFile) {
            throw new Error('Downloaded video file not found');
        }

        const fullPath = path.join(tempDir, videoFile);

        const downloadName = 'video.mp4';

        res.download(fullPath, downloadName, async err => {
            await fs.promises.rm(tempDir, {
                recursive: true,
                force: true
            });

            if (err && !res.headersSent) {
                console.error('SEND ERROR:', err);
            }
        });

    } catch (err) {
        console.error('DOWNLOAD ERROR:', err.message);

        if (tempDir) {
            await fs.promises.rm(tempDir, {
                recursive: true,
                force: true
            });
        }

        if (!res.headersSent) {
            res.status(500).json({
                error: 'Download failed: ' + err.message
            });
        }
    }
});

app.get('/', (req, res) => {
    res.send('YouTube Downloader API is running');
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT}`);
});
