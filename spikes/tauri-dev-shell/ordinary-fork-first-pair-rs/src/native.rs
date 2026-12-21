pub(super) fn ordinary_slot(
    occupied: usize,
    same_owner: bool,
    same_context: bool,
    settling: bool,
) -> bool {
    occupied == 0 || (occupied == 1 && same_owner && !same_context && !settling)
}

pub(super) fn first_pair_slot(
    distinct: bool,
    same_source: bool,
    incoming_pinned: bool,
    peer_pinned: bool,
) -> bool {
    distinct && same_source && incoming_pinned && peer_pinned
}

fn child_marker(context: &str) -> String {
    let digest = Sha256::digest(format!("harness/offline49/{context}"));
    format!("child49-{digest:x}")
}

fn ordinary_terminal_status(sibling_streaming: bool) -> &'static str {
    if sibling_streaming {
        "working"
    } else {
        "needs_attention"
    }
}
