# Poppit

**An AI social media team that plans, creates, schedules and publishes your posts to Instagram and YouTube.**

Tell the Master Agent what you want ("plan a product launch week on Instagram"). It breaks the work into tasks, hands them to specialist agents and brings back the results. You watch them work in an animated office, review what they made, and Poppit publishes it on time.

## The AI team

| Agent | What it does |
|---|---|
| 🧭 Master Agent | Plans the work and coordinates the team |
| 🔎 Research Agent | Finds trends, audiences and competitor insights |
| 🎨 Creator Agent | Drafts posts, captions and visuals |
| 📅 Scheduler Agent | Plans and schedules posts at the best times |
| 📊 Analytics Agent | Tracks performance and spots what works |
| 🎬 Video Editor | Makes short launch videos for Reels and Shorts |

## Features

- **Campaigns:** each brand gets its own posts, plans, files, agent chats and brand profile. A brand profile can be filled in from the brand's website.
- **Posts and calendar:** write posts by hand or turn the agents' drafts into posts, then schedule them in your time zone.
- **Publishing:** posts go straight to Instagram and YouTube through each platform's own API. Videos can come from an upload, Google Drive or, when running locally, your own computer.
- **Video studio:** turns a storyboard into an MP4 with [Hyperframes](https://www.npmjs.com/package/hyperframes).
- **Agent browser:** agents can use a real browser, with a separate profile for each campaign. When a site needs a login, they pause and ask you.
- **Inbox:** read and answer Instagram comments, Instagram DMs and YouTube comments in one place.
- **Analytics:** views, likes, comments and more, read from your connected accounts. Numbers a platform doesn't report are left blank, never made up.
- **Your own AI keys:** users connect their own Gemini and OpenAI keys. Connected account logins are stored encrypted (AES-256-GCM).
- **Billing (optional):** Free, Pro and Agency plans through Cashfree Subscriptions.

## Tech stack

| Area | Used |
|---|---|
| App | Next.js 16, React 19, TypeScript, Tailwind CSS 4, GSAP |
| Agents | OpenAI Agents SDK, with Gemini and OpenAI models |
| Background jobs | Inngest and a separate worker process |
| Data and sign-in | Firebase (Firestore and Authentication) |
| Media | ImageKit, Sharp, Hyperframes |
| Agent browser | Local Chrome, or an E2B desktop sandbox |

## Getting started

You need Node.js 22 or newer, Google Chrome, a Firebase project and an ImageKit account.

1. Clone the repo and install the packages:

   ```bash
   git clone https://github.com/aviralkataria7/Poppit.git
   cd Poppit
   npm install
   ```

2. Create your settings file, then fill it in. [`.env.example`](.env.example) explains every value and where to get it.

   ```bash
   cp .env.example .env
   ```

3. Set up the database (safe to run again):

   ```bash
   npm run db:apply
   ```

4. Start everything:

   ```bash
   npm run dev
   ```

Open <http://localhost:3000>. The Inngest dashboard is at <http://localhost:8288>.

`npm run dev` starts three things: the web app, the Inngest dev server and the agent worker. Agents and scheduled posts only run while all three are up, so keep the computer awake if you have posts scheduled.

### Publishing videos to Instagram from your computer

Instagram downloads each video from a public link. Poppit uses Firebase Storage for that, which needs Firebase's paid plan. When running locally without it, Poppit opens a temporary tunnel to that one file and closes it once the Reel is out. For this, install `cloudflared`:

```bash
brew install cloudflared
```

If Cloudflare's tunnel is down, Poppit tries [Pinggy](https://pinggy.io) over SSH. Set `PUBLISH_VIA_TUNNEL=1` in `.env` to always use a tunnel.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Starts the web app, Inngest and the worker |
| `npm run dev:web` | Starts only the web app |
| `npm run worker` | Starts only the agent worker |
| `npm run build` | Builds the web app for production |
| `npm run start` | Runs the production build |
| `npm run db:apply` | Applies Firestore indexes and missing fields |

## Project structure

```
app/            Pages and API routes
components/     UI components
lib/
  agents/         Agent definitions and their tools
  orchestration/  Plans, tasks and live agent status
  inngest/        Background jobs: agent tasks, publishing, video, analytics
  posts/          Creating, validating and scheduling posts
  social/         Instagram and YouTube login and publishing
  sandbox/        The agents' browser and files
  video/          Storyboards and rendering
worker/         The process that runs the agents
scripts/        Local development and database setup
```
