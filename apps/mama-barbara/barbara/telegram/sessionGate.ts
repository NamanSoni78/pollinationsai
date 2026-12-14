/**
 * Session-gate for BARBARA_INJECT=tmux message delivery.
 *
 * loop.sh runs the Claude Code session with --dangerously-skip-permissions
 * holding the owner's paid balance, bot token, and composio-connected
 * accounts; a paste is typed input INTO that session. Group policy
 * deliberately delivers messages from senders the owner never allowlisted
 * (anyone in a group an owner is in, requiring only an @mention), so
 * untrusted text must never reach the paste queue: without this gate, a
 * non-allowlisted sender's mention is executed as a request by a
 * permissions-free agent. This module is dependency-free so it can be unit
 * tested under node --test without the bot runtime.
 */

export const TMUX_INJECT_ROLES = new Set(["owner", "allowed"]);

export interface SenderRoleInput {
    /** Telegram user id of the sender, stringified. */
    senderId: string;
    /** Access-set owner ids (BARBARA_OWNER_IDS), stringified. */
    ownerIds: Set<string>;
    /** access.allowFrom — ids the owner explicitly allowed. */
    allowFrom: string[];
}

export function senderRole({
    senderId,
    ownerIds,
    allowFrom,
}: SenderRoleInput): "owner" | "allowed" | "group member" {
    if (ownerIds.has(senderId)) return "owner";
    if (allowFrom.includes(senderId)) return "allowed";
    return "group member";
}

/**
 * Only owner/allowed senders may inject typed input into the privileged
 * session. Group members' messages still flow to the notification path (the
 * agent decides how to answer them); what is gated is the *session input
 * channel*, which is the privileged boundary.
 */
export function canInjectSession({
    senderId,
    ownerIds,
    allowFrom,
}: SenderRoleInput): boolean {
    return TMUX_INJECT_ROLES.has(senderRole({ senderId, ownerIds, allowFrom }));
}
