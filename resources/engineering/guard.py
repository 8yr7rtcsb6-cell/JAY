"""Closes doors that no job needs. Runs inside FreeCAD and Blender before anything else.

This covers what Python can do. Together with the empty folder, the bare environment and the time
limit set by JAY, a damaged or hostile file has little to reach.
"""

import sys

CLOSED = (
    "socket.", "subprocess.", "os.system", "os.exec", "os.fork", "os.posix_spawn", "os.spawn",
    "os.startfile", "pty.", "urllib.", "http.", "ftplib.", "smtplib.", "webbrowser.",
)


def _check(event, args):
    if event.startswith(CLOSED):
        raise PermissionError("JAY's workers don't use " + event)


def close(seconds):
    try:
        import resource  # not on Windows

        resource.setrlimit(resource.RLIMIT_CPU, (seconds, seconds + 5))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    except (ImportError, ValueError, OSError):
        pass
    sys.addaudithook(_check)
