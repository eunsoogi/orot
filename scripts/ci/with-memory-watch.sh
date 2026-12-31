#!/usr/bin/env bash
# Runs a command and watches the available memory of the Linux runner (#5096). A runner without memory
# stops answering and loses its log, so the command ends as failed before that.
# The command keeps its output and exit status. Memory that cannot be read changes neither.
set -uo pipefail

meminfo=/proc/meminfo
# There is nothing to read on macOS.
[[ -r "$meminfo" ]] || exec "$@"

readonly interval=5 low_mb=1000 stop_mb=500 step_mb=512
available='' total='' lowest='' lowest_at=0 step='' listed='' below=0 stopped='' status=''

read_memory() {
  local key value _
  available=''
  while read -r key value _; do
    if [[ "$key" == MemTotal: ]]; then total=$((value / 1024)); fi
    if [[ "$key" == MemAvailable: ]]; then available=$((value / 1024)); fi
  done 2>/dev/null <"$meminfo"
  [[ -n "$available" ]]
}

# Names, process numbers and sizes only: arguments and variables can hold private values.
# Starts no other program, because that may fail without memory.
list_processes() {
  local file key value _ name pid rss
  printf 'Processes with at least 50 MB (name, PID, resident MB), %s MB available:\n' "$available"
  for file in /proc/[0-9]*/status; do
    name='' pid='' rss=0
    while read -r key value _; do
      if [[ "$key" == Name: ]]; then name="$value"; fi
      if [[ "$key" == Pid: ]]; then pid="$value"; fi
      if [[ "$key" == VmRSS: ]]; then rss=$((value / 1024)); fi
    done 2>/dev/null <"$file"
    if ((rss >= 50)); then printf '  %s %s %s\n' "$name" "$pid" "$rss"; fi
  done
}

end_command() { kill "-$1" -- "-$command_pid" 2>/dev/null; }

check_memory() {
  # Still running one interval after the end signal: more memory by now does not make the run valid.
  if [[ -n "$stopped" ]]; then
    end_command KILL
    return
  fi
  read_memory || return
  if [[ -z "$lowest" ]] || ((available < lowest)); then lowest=$available lowest_at=$SECONDS; fi
  # A runner that is shut down never writes the last line. One line for each step keeps this short.
  if [[ -z "$step" ]] || ((lowest / step_mb < step)); then
    step=$((lowest / step_mb))
    printf 'Lowest available memory so far: %s MB, %s s after the start\n' "$lowest" "$lowest_at"
  fi
  if [[ -z "$listed" ]] && ((available < low_mb)); then
    listed=1
    list_processes
  fi
  if ((available < stop_mb)); then below=$((below + 1)); else below=0; fi
  if ((below == 2)); then
    stopped=1
    list_processes
    printf '::error title=Runner out of memory::Ended the tests: less than %s MB of memory was available twice in a row.\n' "$stop_mb"
    end_command TERM
  fi
}

# This script is the watch itself, so no watch can outlive it. The command runs beside it in its own
# process group and reports its number and then its exit status through the pipe.
exec 4>&1
exec 3< <(
  set -m
  "$@" >&4 4>&- &
  printf '%s\n' "$!"
  wait "$!"
  printf '%s\n' "$?"
)
read -r -u 3 command_pid
trap 'end_command TERM' HUP INT TERM

while true; do
  check_memory
  asked=$SECONDS
  read -r -t "$interval" -u 3 status && break
  # 1 before the time ran out: the pipe is closed, so the exit status is lost and the run can only fail.
  if (($? == 1 && SECONDS - asked < interval - 1)); then
    printf 'Ended the tests: their exit status was lost.\n'
    end_command KILL
    break
  fi
done

if [[ -n "$stopped" ]]; then
  end_command KILL
  [[ "$status" == 0 ]] && status=1
fi
printf 'Lowest available memory: %s MB of %s MB, %s s after the start\n' "${lowest:-unknown}" "${total:-unknown}" "$lowest_at"
exit "${status:-1}"
