# cc-applet

A Cinnamon applet that shows your active Claude Code sessions, with an animated Clawd for each state.

![The applet on the panel, with the list of sessions above it](docs/screenshot.png)

Hover over the applet to see the name of each session and how long Claude has worked on the current turn. Click it to open a menu, then click a session to go to its window. Sessions of the VS Code extension also open in their own tab.

## States

The panel shows one Clawd for each state that has sessions, followed by how many there are. The most urgent state comes first.

|                                | State            | When                                                      | Sound            |
| ------------------------------ | ---------------- | --------------------------------------------------------- | ---------------- |
| ![](docs/clawd/attention.gif)  | Needs attention  | Claude is waiting for a permission or an answer           | After 10 seconds |
| ![](docs/clawd/error.gif)      | Error            | The turn stopped because of an API error                  | Yes              |
| ![](docs/clawd/working.gif)    | Working          | A turn is running, including its subagents                | No               |
| ![](docs/clawd/done-long.gif)  | Done, long turn  | Claude worked for 1 minute or more                        | Yes              |
| ![](docs/clawd/done-quick.gif) | Done, quick turn | Claude worked for less than 1 minute                      | No               |
| ![](docs/clawd/idle.gif)       | Idle             | Nothing to do, or the turn ended more than 10 minutes ago | No               |

The time only counts while Claude is working. It stops while Claude waits for you.

To change the limits or turn off a sound, right click the applet and choose **Configure**.

## Install

You need Cinnamon, Claude Code, Python 3 and [Task](https://taskfile.dev). The applet was tested on Cinnamon 6.6 and only supports horizontal panels.

1. Clone the repository and link the applet:

    ```sh
    git clone https://github.com/willpinha/cc-applet
    cd cc-applet
    task install
    ```

2. Install the plugin that reports the state of your sessions:

    ```sh
    claude plugin marketplace add willpinha/cc-applet
    claude plugin install cc-applet@cc-applet
    ```

3. Right click the panel, choose **Applets** and add **Claude Code sessions**.

Sessions that were already open only report finished turns and errors after you restart them.

## Uninstall

Remove the applet from the panel, then run:

```sh
claude plugin marketplace remove cc-applet
task uninstall
```

## How it works

The applet combines two sources:

- **Hooks**, installed by the plugin, record how each turn starts and ends in `$XDG_RUNTIME_DIR/cc-applet`. They store the state, its timestamps, the folder and the process ID. They never store your prompts or Claude's responses.
- **The session registry** that Claude Code keeps in `~/.claude/sessions` tells the name of each session and if it is busy, waiting or idle.

The registry is internal to Claude Code and may change. If that happens, the applet keeps working with the hooks alone and shows the folder of each session instead of its name.

## Development

| Path                 | Content                            |
| -------------------- | ---------------------------------- |
| `applet/sessions.js` | Rules for states, times and sounds |
| `applet/sprites.js`  | Every frame of every Clawd         |
| `applet/store.js`    | Reads the registry and the records |
| `applet/applet.js`   | Panel, tooltip and menu            |
| `plugin/`            | Claude Code plugin with the hooks  |

Run the tests with `task test`.

To use the plugin from your clone, run `claude plugin marketplace add ./` instead. Changes to the hooks then apply to new sessions. For changes to the applet, restart Cinnamon with Ctrl+Alt+Esc.

## License

MIT. This project is not affiliated with Anthropic. Clawd is Anthropic's mascot.
