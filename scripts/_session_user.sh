# Shared privilege drop for commands launched by the lab and capture scripts.
# Sourced by the launchers after defining die().

prepare_session_user() {
    local account user unused uid gid gecos home shell
    account="$(getent passwd kali)" || die "account kali not found"
    IFS=: read -r user unused uid gid gecos home shell <<<"$account"
    [[ "$user" == kali && "$uid" =~ ^[1-9][0-9]*$ && "$gid" =~ ^[1-9][0-9]*$ \
        && "$home" == /* ]] || die "account kali must have a non-root UID and GID and an absolute home"
    command -v setpriv >/dev/null 2>&1 || die "missing tool: setpriv"

    SESSION_UID="$uid"
    SESSION_GID="$gid"
    SESSION_COMMAND=(
        setpriv --reuid "$uid" --regid "$gid" --clear-groups --no-new-privs --
        env -u http_proxy -u https_proxy -u all_proxy -u no_proxy
        -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u NO_PROXY
        "HOME=$home" "USER=$user" "LOGNAME=$user" "SHELL=$shell"
        "PATH=$home/.local/bin:$home/bin:/usr/local/bin:/usr/bin:/bin"
    )
}
