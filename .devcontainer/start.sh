#!/usr/bin/env bash
# Runs every time you open the codespace: makes the game link public so friends
# can join without a GitHub login, then starts the game server.

# Already running (for example, the codespace is open in a second tab)? Just show the link.
if curl -fs http://localhost:3000/health >/dev/null 2>&1; then
  echo "  The game server is already running."
  [ -n "$CODESPACE_NAME" ] && echo "  Game link: https://$CODESPACE_NAME-3000.$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN"
  exit 0
fi

if [ -n "$CODESPACE_NAME" ]; then
  (
    # The port has to exist before it can be made public, so keep trying for a bit.
    for i in $(seq 1 30); do
      if gh codespace ports visibility 3000:public -c "$CODESPACE_NAME" >/dev/null 2>&1; then
        echo ""
        echo "  The game link is public. Friends can open it without signing in."
        exit 0
      fi
      sleep 3
    done
    echo ""
    echo "  Could not make the link public automatically."
    echo "  Open the PORTS tab, right-click port 3000, choose Port Visibility > Public."
  ) &
fi

npm start
