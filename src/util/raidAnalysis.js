/*
    Copyright (C) 2024 ApachE

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    Raid Time Analysis — Analyzes Battlemetrics player session history
    to determine optimal offline windows (best time to raid).
*/

const Jimp = require('jimp');
const Path = require('path');

const RAID_ANALYSIS_CACHE_HOURS = 6; /* Re-fetch every 6 hours */

/**
 *  Analyze player sessions to build a 24-hour online probability heatmap
 *  and determine the best raid window (longest consecutive offline period).
 *
 *  @param {Array} sessions Array of { start: ISO, stop: ISO|null } objects.
 *  @param {number} daysToAnalyze Number of days to look back (default 14).
 *  @return {object|null} Analysis result or null if insufficient data.
 */
function analyzeRaidTime(sessions, daysToAnalyze = 14) {
    if (!sessions || sessions.length < 3) {
        return null;
    }

    const now = new Date();
    const cutoff = new Date(now.getTime() - daysToAnalyze * 24 * 60 * 60 * 1000);

    /* Filter sessions within the analysis period */
    const relevant = sessions.filter(s => {
        const stop = s.stop ? new Date(s.stop) : now;
        return stop >= cutoff;
    });
    if (relevant.length < 3) return null;

    /* 24-hour heatmap: for each hour, track unique day-slots the player was online */
    const hourDays = Array.from({ length: 24 }, () => new Set());
    const allDays = new Set();

    for (const session of relevant) {
        const start = new Date(Math.max(new Date(session.start).getTime(), cutoff.getTime()));
        const stop = session.stop ? new Date(session.stop) : now;

        let current = new Date(start);
        while (current < stop) {
            const hour = current.getUTCHours();
            const dayKey = current.toISOString().split('T')[0];
            hourDays[hour].add(dayKey);
            allDays.add(dayKey);
            current = new Date(current.getTime() + 60 * 60 * 1000);
        }
    }

    const totalDays = Math.max(allDays.size, 1);

    /* Normalize to probability 0.0–1.0 */
    const probabilities = hourDays.map(days => Math.min(days.size / totalDays, 1.0));

    /* Find best raid window: longest consecutive low-probability stretch */
    const avgProb = probabilities.reduce((a, b) => a + b, 0) / 24;
    const threshold = Math.min(avgProb * 0.6, 0.35);

    let bestStart = -1;
    let bestLength = 0;

    for (let sh = 0; sh < 24; sh++) {
        let length = 0;
        for (let offset = 0; offset < 24; offset++) {
            const hour = (sh + offset) % 24;
            if (probabilities[hour] <= threshold) {
                length++;
            } else {
                break;
            }
        }
        if (length > bestLength) {
            bestLength = length;
            bestStart = sh;
        }
    }

    /* Fallback: if no clear window, use 3h around the minimum */
    if (bestLength < 2) {
        let minProb = 1;
        let minHour = 0;
        for (let h = 0; h < 24; h++) {
            if (probabilities[h] < minProb) {
                minProb = probabilities[h];
                minHour = h;
            }
        }
        bestStart = (minHour - 1 + 24) % 24;
        bestLength = 3;
    }

    const bestEnd = (bestStart + bestLength) % 24;

    /* Confidence based on data quality */
    let confidence = 'low';
    if (relevant.length >= 10 && totalDays >= 5) confidence = 'high';
    else if (relevant.length >= 5 && totalDays >= 3) confidence = 'medium';

    /* Average daily play hours */
    const avgDailyPlayHours = probabilities.reduce((sum, p) => sum + p, 0);

    return {
        bestRaidStart: bestStart,
        bestRaidEnd: bestEnd,
        bestRaidLength: bestLength,
        probabilities: probabilities,
        avgDailyPlayHours: Math.round(avgDailyPlayHours * 10) / 10,
        totalSessions: relevant.length,
        daysAnalyzed: totalDays,
        confidence: confidence,
        updatedAt: now.toISOString()
    };
}

/**
 *  Check if a cached raid analysis is still fresh.
 *  @param {object} analysis Cached analysis object with updatedAt field.
 *  @return {boolean} True if the cache is still valid.
 */
function isAnalysisFresh(analysis) {
    if (!analysis || !analysis.updatedAt) return false;
    const age = Date.now() - new Date(analysis.updatedAt).getTime();
    return age < RAID_ANALYSIS_CACHE_HOURS * 60 * 60 * 1000;
}

/**
 *  5x7 pixel font for digits 0-9 and colon/percent/h. Each glyph is 5-wide, 7-tall.
 *  1 = pixel on, 0 = pixel off. Stored as arrays of 7 rows, each row is 5 bits.
 */
const GLYPHS = {
    '0': [0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E],
    '1': [0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E],
    '2': [0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F],
    '3': [0x0E, 0x11, 0x01, 0x06, 0x01, 0x11, 0x0E],
    '4': [0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02],
    '5': [0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E],
    '6': [0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E],
    '7': [0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
    '8': [0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E],
    '9': [0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C],
    '%': [0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03],
    'h': [0x10, 0x10, 0x16, 0x19, 0x11, 0x11, 0x11],
};

/* ─── Fast buffer helpers (avoid Jimp.setPixelColor overhead) ────────── */

/**
 *  Set a pixel directly in a Jimp bitmap buffer. No bounds check for speed.
 */
function setPixelFast(buf, w, x, y, r, g, b, a) {
    const idx = (y * w + x) << 2;
    buf[idx] = r; buf[idx + 1] = g; buf[idx + 2] = b; buf[idx + 3] = a;
}

/**
 *  Fill a rectangle directly in the bitmap buffer. Clipped to image bounds.
 */
function fillRect(buf, imgW, imgH, rx, ry, rw, rh, r, g, b, a) {
    const x0 = Math.max(rx, 0);
    const y0 = Math.max(ry, 0);
    const x1 = Math.min(rx + rw, imgW);
    const y1 = Math.min(ry + rh, imgH);
    for (let y = y0; y < y1; y++) {
        let idx = (y * imgW + x0) << 2;
        for (let x = x0; x < x1; x++) {
            buf[idx] = r; buf[idx + 1] = g; buf[idx + 2] = b; buf[idx + 3] = a;
            idx += 4;
        }
    }
}

/**
 *  Draw a text string directly into a bitmap buffer using the pixel font.
 */
function drawTextBuf(buf, imgW, imgH, text, startX, startY, r, g, b, scale) {
    let cx = startX;
    for (const ch of text) {
        const glyph = GLYPHS[ch];
        if (!glyph) { cx += 4 * scale; continue; }
        for (let row = 0; row < 7; row++) {
            for (let col = 0; col < 5; col++) {
                if (glyph[row] & (0x10 >> col)) {
                    for (let sy = 0; sy < scale; sy++) {
                        for (let sx = 0; sx < scale; sx++) {
                            const px = cx + col * scale + sx;
                            const py = startY + row * scale + sy;
                            if (px >= 0 && px < imgW && py >= 0 && py < imgH) {
                                const idx = (py * imgW + px) << 2;
                                buf[idx] = r; buf[idx + 1] = g; buf[idx + 2] = b; buf[idx + 3] = 255;
                            }
                        }
                    }
                }
            }
        }
        cx += 6 * scale;
    }
}

/**
 *  Measure the pixel width of a text string at a given scale.
 */
function measureText(text, scale = 1) {
    return text.length * 6 * scale - scale;
}

/**
 *  Generate a 24-hour activity heatmap bar chart as a PNG image.
 *  Uses direct buffer manipulation for maximum speed (~10x faster than setPixelColor).
 *
 *  @param {object} analysis Result from analyzeRaidTime().
 *  @param {string} playerName Player name to display on chart.
 *  @param {string} savePath Absolute path to save the PNG file.
 *  @return {string|null} The saved file path, or null on error.
 */
async function generateHeatmapImage(analysis, playerName, savePath) {
    if (!analysis) return null;

    const W = 512;
    const H = 180;
    const PAD_L = 10;
    const PAD_R = 10;
    const PAD_T = 8;
    const PAD_B = 32;
    const BAR_AREA_W = W - PAD_L - PAD_R;
    const BAR_AREA_H = H - PAD_T - PAD_B;
    const BAR_W = Math.floor(BAR_AREA_W / 24);
    const GAP = 2;

    const { probabilities, bestRaidStart, bestRaidLength } = analysis;
    const maxProb = Math.max(...probabilities, 0.01);

    /* Create image — fill background via buffer directly */
    const image = new Jimp(W, H, 0x1A1A2EFF);
    const buf = image.bitmap.data;

    /* Color constants */
    const cGreenHi = [0, 230, 64];
    const cGreenLo = [25, 60, 30];
    const cRaid = [206, 65, 43];
    const cEmpty = [35, 35, 55];
    const cDimW = [140, 140, 160];
    const cRaidT = [206, 65, 43];
    const cBorder = [60, 60, 80];

    /* Build raid-window hour set */
    const raidHours = new Set();
    for (let i = 0; i < bestRaidLength; i++) {
        raidHours.add((bestRaidStart + i) % 24);
    }

    /* Draw bars using fillRect (bulk) */
    for (let h = 0; h < 24; h++) {
        const x = PAD_L + h * BAR_W;
        const bw = Math.min(BAR_W - GAP, W - PAD_R - x);
        const prob = probabilities[h];
        const barH = Math.max(Math.round((prob / maxProb) * BAR_AREA_H), 3);
        const barY = PAD_T + BAR_AREA_H - barH;
        const inRaid = raidHours.has(h);

        /* Background (empty part) */
        fillRect(buf, W, H, x, PAD_T, bw, BAR_AREA_H, cEmpty[0], cEmpty[1], cEmpty[2], 255);

        /* Filled bar */
        let r, g, b;
        if (inRaid) {
            r = cRaid[0]; g = cRaid[1]; b = cRaid[2];
        } else {
            const t = prob / maxProb;
            r = Math.round(cGreenLo[0] + (cGreenHi[0] - cGreenLo[0]) * t);
            g = Math.round(cGreenLo[1] + (cGreenHi[1] - cGreenLo[1]) * t);
            b = Math.round(cGreenLo[2] + (cGreenHi[2] - cGreenLo[2]) * t);
        }
        fillRect(buf, W, H, x, barY, bw, barH, r, g, b, 255);

        /* Raid indicator line (3px below bars) */
        if (inRaid) {
            fillRect(buf, W, H, x, PAD_T + BAR_AREA_H, bw, 3, cRaid[0], cRaid[1], cRaid[2], 255);
        }
    }

    /* Hour labels (0–23) below each bar */
    for (let h = 0; h < 24; h++) {
        const x = PAD_L + h * BAR_W;
        const label = h.toString();
        const textW = measureText(label, 1);
        const barCenter = x + Math.floor((BAR_W - GAP) / 2);
        const textX = barCenter - Math.floor(textW / 2);
        const c = raidHours.has(h) ? cRaidT : cDimW;
        drawTextBuf(buf, W, H, label, textX, PAD_T + BAR_AREA_H + 6, c[0], c[1], c[2], 1);
    }

    /* "h" suffix */
    const lastX = PAD_L + 23 * BAR_W + BAR_W;
    drawTextBuf(buf, W, H, 'h', lastX, PAD_T + BAR_AREA_H + 6, cDimW[0], cDimW[1], cDimW[2], 1);

    /* 2px outer border */
    fillRect(buf, W, H, 0, 0, W, 2, cBorder[0], cBorder[1], cBorder[2], 255);
    fillRect(buf, W, H, 0, H - 2, W, 2, cBorder[0], cBorder[1], cBorder[2], 255);
    fillRect(buf, W, H, 0, 0, 2, H, cBorder[0], cBorder[1], cBorder[2], 255);
    fillRect(buf, W, H, W - 2, 0, 2, H, cBorder[0], cBorder[1], cBorder[2], 255);

    await image.writeAsync(savePath);
    return savePath;
}

/**
 *  Compose the grid crop and heatmap images into one vertical stack.
 *  If only one image exists, returns it as-is.
 *
 *  @param {string|null} gridImagePath Path to grid crop PNG.
 *  @param {string|null} heatmapPath Path to heatmap PNG.
 *  @param {string} outputPath Path to save the combined image.
 *  @return {string|null} Path to the combined image or null.
 */
async function composeTrackerImage(gridImagePath, heatmapPath, outputPath) {
    const Fs = require('fs');

    const hasGrid = gridImagePath && Fs.existsSync(gridImagePath);
    const hasHeat = heatmapPath && Fs.existsSync(heatmapPath);

    if (!hasGrid && !hasHeat) return null;
    if (hasGrid && !hasHeat) return gridImagePath;
    if (!hasGrid && hasHeat) return heatmapPath;

    /* Both exist — stack vertically with 4px gap */
    try {
        const gridImg = await Jimp.read(gridImagePath);
        const heatImg = await Jimp.read(heatmapPath);

        const w = Math.max(gridImg.bitmap.width, heatImg.bitmap.width);
        const gap = 6;
        const h = gridImg.bitmap.height + gap + heatImg.bitmap.height;

        const composite = new Jimp(w, h, 0x1A1A2EFF);

        /* Center grid image horizontally */
        const gridX = Math.floor((w - gridImg.bitmap.width) / 2);
        composite.composite(gridImg, gridX, 0);

        /* Center heatmap horizontally */
        const heatX = Math.floor((w - heatImg.bitmap.width) / 2);
        composite.composite(heatImg, heatX, gridImg.bitmap.height + gap);

        await composite.writeAsync(outputPath);
        return outputPath;
    } catch (e) {
        /* Fallback: return whichever exists */
        return hasGrid ? gridImagePath : heatmapPath;
    }
}

/**
 *  Format hour number to HH:00 string.
 *  @param {number} h Hour 0–23.
 *  @return {string} Formatted time.
 */
function formatHour(h) {
    return `${h.toString().padStart(2, '0')}:00`;
}

/**
 *  Build session objects from a player's local connectionLog.
 *  Fallback when the BM sessions API is unavailable (requires auth).
 *
 *  @param {Array} connectionLog Array of { type: 0|1, time: ISO } (0=login, 1=logout), newest first.
 *  @return {Array} Array of { start, stop } session objects.
 */
function buildSessionsFromConnectionLog(connectionLog) {
    if (!connectionLog || connectionLog.length === 0) return [];

    const sessions = [];
    let currentStart = null;

    /* connectionLog is newest-first; reverse to process chronologically */
    const sorted = [...connectionLog].reverse();

    for (const entry of sorted) {
        if (entry.type === 0) {          /* Login */
            currentStart = entry.time;
        } else if (entry.type === 1) {   /* Logout */
            if (currentStart) {
                sessions.push({ start: currentStart, stop: entry.time });
                currentStart = null;
            }
        }
    }

    /* If player is currently online, add an open session */
    if (currentStart) {
        sessions.push({ start: currentStart, stop: null });
    }

    return sessions;
}

module.exports = {
    analyzeRaidTime,
    isAnalysisFresh,
    generateHeatmapImage,
    composeTrackerImage,
    buildSessionsFromConnectionLog,
    formatHour,
    RAID_ANALYSIS_CACHE_HOURS
};
