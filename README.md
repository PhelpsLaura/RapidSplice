# Rapid Splice

Rapid Splice is a simple UI wrapper for cutting and concatenating videos with ffmpeg. I created this to simplify the tedious process of editing long stream compilations - no more waiting hours for videos to export, no more carefully typing timestamps into the terminal by hand.

This is a personal project. I have only tested on macOS thus far, but it should in theory be compatible with Windows and Linux. If you use this and have any feedback, please let me know!

# Project Setup

### Prerequisites

Rapid Splice requires ffmpeg (which includes ffprobe) to be installed.

https://ffmpeg.org/download.html

### Install

```bash
$ npm install
```

### Development

```bash
$ npm run dev
```

### Build

```bash
# For windows
$ npm run build:win

# For macOS
$ npm run build:mac

# For Linux
$ npm run build:linux
```

# Basic Instructions

**To Trim:**

1. Load the video you want to trim into the editor.
2. Scrub until you find the timestamp you want the video to start at, and hit `i` (set the `in` point).
3. Find the timestamp you want the video to end at, and hit `o` (set the `out` point).
4. Click `Add Clip`
5. Click `Export`

**To join multiple videos into the same clip**

1. Add the first clip as above.
2. Add any other clips you need from the same video source.
3. Click `Open` to add another video, add clips following the same instructions. Note that all videos need to have the same resolution, frame rate, and codec.
4. To reorder a clip, click the left and right arrows on the clip's card. To delete a clip, click the X.
5. Click `Export`

That's it, it's really that simple. For now at least - I plan to add more robust features in the coming months. But this isn't meant to replace a traditional video editor. This is a focused tool for stitching long videos together without waiting for them to re-encode.

**A couple notes about the downsides:**

Rapid Splice only ever uses stream copy to join clips. It doesn't re-encode videos. This means exports can be a little choppy - it'll start at the nearest keyframe to the timestamp you choose, which could be up to a few seconds off. That's the tradeoff for how quick it runs, and why I only really recommend using Rapid Splice for long compilation-style videos.

# Project Roadmap

I've made this repo public with the basic MVP, but here's what I plan for the future:

- **Quality of Life features** - the ability to switch between videos you've already loaded in, an undo button, better error messages when something goes wrong.
- **Fine-grain timestamp selection** - easily grab the right timestamp from long videos, plus the ability to drag the in/out points
- **Re-encode support** - An option to re-encode videos. This will be slower, but will allow for more precise cutting and will allow stitching clips with mixed formats.

## AI Disclosure

Used Claude to get the project up and running, help with some features and review my code along the way.
