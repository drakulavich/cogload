# cognitive-load plugin screencast for the top of the README.
#
# Recorded against the synthetic fixture through scripts/demo-fixture.ts, never against
# real transcripts: the plugin runs `cogload` from PATH, and the sandbox's bin/cogload
# reads only the fixture. Claude Code itself runs under your own account, since a
# temporary HOME opens its first-run screen; the plugin's store goes to a throwaway
# directory so your rests and skips are not touched, and your user settings (status
# line, language, other plugins) are left out of the run. The active hours are set to
# have ended an hour before the recording, so its prompts fall in the off hours.
# vhs 0.12.1 records it; 0.12.0 wrote no file (see assets/demo.tape). The launch line unsets the
# CLAUDE* variables a Claude Code session passes down, so it can be recorded from one.
#
# 1. Once: create /tmp/cogload-demo and trust it in Claude Code (run `claude` there and
#    answer yes), so the recording opens on the prompt, not on the trust question.
#
# 2. Record within five minutes of building the sandbox. Its live session's last action
#    is four minutes old, so the streak is past 40 minutes and the rest starts on the
#    first reading; ten minutes after the build the streak has ended.
#
#      DIR=$(bun scripts/demo-fixture.ts)
#      PATH="$DIR/bin:$PATH" CLAUDE_CODE_PLUGIN_CACHE_DIR=$(mktemp -d) vhs assets/plugin.tape
#
#    One turn goes to the model: the skip line alone lifts the rest and sends only
#    that, so the reply is a line about the lifted rest and varies between runs. The
#    held prompt is dropped, and /cogload is the plugin's own command. The sandbox has
#    six sessions in the last 30 minutes and 12 decisions, so the reading after the skip
#    brings the decisions toast and then the active-sessions one.
#
# 3. The WebP, budgets and ffmpeg steps are the same as in assets/demo.tape, with
#    plugin.mp4 and plugin.webp.

Output assets/plugin.mp4

Set Shell "bash"
Set Theme "Catppuccin Mocha"
Set Padding 24
Set TypingSpeed 50ms
Set Width 1500
Set Height 800
Set FontSize 22

Hide
Type `unset $(compgen -e | grep "^CLAUDE" | grep -v PLUGIN_CACHE_DIR); P="$PWD/plugin"; H="{\"activeFrom\":\"$(date -v+1H +%H:00)\",\"activeUntil\":\"$(date -v-1H +%H:00)\"}"`
Enter
Type `cd /tmp/cogload-demo && clear && claude --plugin-dir "$P" --setting-sources project --settings "{\"permissions\":{\"defaultMode\":\"default\"},\"pluginConfigs\":{\"cognitive-load@inline\":{\"options\":$H}}}"`
Enter
Sleep 1500ms
Show

# 1. the welcome toast, then the rest starts: its toast, and the band with the rest's end
Sleep 7s

# 2. the first prompt after the active hours gets their toast; during the rest it is
#    queued: it stays in the box and goes when the rest ends
Type "add a retry to the fetch call"
Sleep 400ms
Enter
Sleep 5s

# 3. a skip with a reason lifts the rest and gives the prompt back; the prompt's reading
#    brings the decisions toast, then the active-sessions toast; the band shows `6 sessions`
#    and the off hours
Ctrl+U
Sleep 400ms
Type "skip: prod is down, fixing it"
Sleep 400ms
Enter
Sleep 7s

# 4. what drives the hour, and the week's rests taken and skipped
Ctrl+U
Sleep 400ms
Type "/cogload"
Sleep 800ms
Enter
Sleep 5s
