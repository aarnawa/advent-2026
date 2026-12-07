# Day 3: Whisker Maze

A browser game where your cursor becomes a mouse. Collect the cheese and avoid
the hidden mousetraps.

- **You are the mouse.** Click the maze to lock your cursor; walls are solid.
  Arrow keys and WASD work too.
- **Traps are invisible.** Step on one and you're back at the start, minus the
  cheese you collected on that level.
- **Watch the whiskers.** They tremble and turn red when a hidden trap is close.

It has its own repo, so the code lives there:

- **Code:** [aarnawa/whisker-maze](https://github.com/aarnawa/whisker-maze)

## Run it

```bash
git clone https://github.com/aarnawa/whisker-maze.git
cd whisker-maze
python3 -m http.server 8000   # then open http://localhost:8000
```
