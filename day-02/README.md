# Day 2: Episodic

Letterboxd, but for shows: a social diary and forum for TV, one episode at a
time. Rate what you watched, talk about it in that episode's thread, and never
see past where you are.

- **Every episode has its own thread**, rating chart and live updates.
- **Spoilers stay face down.** Anything past the last episode you logged isn't
  just blurred. It isn't in the page.
- **AI overviews** sum up what people think of an episode or show, and every
  claim links to the posts it came from.

It has its own repo, so the code lives there:

- **Code:** [aarnawa/episodic](https://github.com/aarnawa/episodic)

## Run it

Needs Docker, plus Node 24.11 or newer and `pnpm` for the demo data.

```bash
git clone https://github.com/aarnawa/episodic.git
cd episodic
docker compose -f deploy/compose/docker-compose.yml --profile app up -d --build
pnpm install
pnpm seed                     # then open http://localhost:3000
```
