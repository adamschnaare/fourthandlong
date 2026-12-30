# Fourth and Long

An American football game for the browser. Call plays, throw, run, kick and play defense against the computer.

## Play

Open `index.html` in a browser. There is nothing to install or build.

| Key | Action |
| --- | --- |
| Arrows or WASD | Move |
| Space | Snap. Spin as a runner, dive as a defender |
| 1 to 5 | Throw to that receiver (tap for a bullet, hold for a lob), or click them |
| X | Throw the ball away |
| Shift | Sprint |
| Q | Switch defender |
| P | Pause |

On a touch screen, drag on the left to move, tap the field to snap and tap a receiver to throw.

## Not in the game

Penalties, kick returns (kickoffs start at the 30, punts are fair caught) and onside kicks.

## Code

- `js/sim.js`: rules, playbook, player movement and the computer coach. No DOM.
- `js/render.js`: the canvas renderer: camera, stadium, field and ball.
- `js/player.js`: player poses and animation.
- `js/main.js`: input, screens and game flow.
- `js/audio.js`: synthesized sound.

Run the tests with `node --test`. One of them plays full computer games and checks the averages stay believable.
