#![forbid(unsafe_code)]
use serde::{Deserialize, Serialize};

// JSON.parse preserves a numeric value, not the integer/decimal spelling.
#[derive(PartialEq, Deserialize, Serialize)]
#[serde(try_from = "f64")]
struct Unit(u16);

impl TryFrom<f64> for Unit {
    type Error = &'static str;
    fn try_from(value: f64) -> Result<Self, Self::Error> {
        let unit = value as u16;
        if f64::from(unit) == value {
            Ok(Self(unit))
        } else {
            Err("invalid unit")
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Batch {
    tokens: Vec<Vec<Unit>>,
    candidates: Vec<Candidate>,
    limit: Unit,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Candidate {
    haystack: Vec<Unit>,
    body: Vec<Unit>,
    tie: Unit,
}

#[derive(Serialize)]
struct Hit<'a> {
    index: usize,
    score: usize,
    snippet: &'a [Unit],
}

pub fn replay(encoded: &str) -> Option<String> {
    if encoded.len() > 5_000_000 {
        return None;
    }
    let batch: Batch = serde_json::from_str(encoded).ok()?;
    if !(1..=100).contains(&batch.limit.0)
        || batch.tokens.len() > 256
        || batch.tokens.iter().any(|t| t.len() < 2)
        || batch.tokens.iter().map(Vec::len).sum::<usize>() > 512
        || batch.candidates.len() > 32
        || batch.candidates.iter().any(|c| {
            usize::from(c.tie.0) >= batch.candidates.len()
                || c.body.len() > 8192
                || c.haystack.len() > 16384
        })
    {
        return None;
    }

    let mut hits = Vec::new();
    for (index, candidate) in batch.candidates.iter().enumerate() {
        let mut score = 0;
        let mut earliest = usize::MAX;
        for token in &batch.tokens {
            if let Some(offset) = candidate
                .haystack
                .windows(token.len())
                .position(|s| s == token)
            {
                score += 1;
                earliest = earliest.min(offset);
            }
        }
        if score == 0 {
            continue;
        }
        // Preserve the panel's offset in the full metadata haystack, applied
        // to the whitespace-compacted body, even across a surrogate boundary.
        let start = earliest.saturating_sub(80).min(candidate.body.len());
        let end = (start + 240).min(candidate.body.len());
        hits.push(Hit {
            index,
            score,
            snippet: &candidate.body[start..end],
        });
    }
    hits.sort_by_key(|h| (std::cmp::Reverse(h.score), batch.candidates[h.index].tie.0));
    hits.truncate(usize::from(batch.limit.0));
    serde_json::to_string(&hits).ok()
}

#[cfg(test)]
mod tests {
    use super::replay;
    #[test]
    fn rejects_bad_private_inputs() {
        let valid = r#"{"tokens":[[97,98]],"candidates":[{"haystack":[97,98],"body":[55296],"tie":0}],"limit":1}"#;
        assert_eq!(
            replay(valid).unwrap(),
            r#"[{"index":0,"score":1,"snippet":[55296]}]"#
        );
        for invalid in [
            valid.replace("97,98", "97"),
            valid.replace("55296", "65536"),
            valid.replace(":1}", ":101}"),
            valid.replace(":0}", ":1}"),
            valid.replace("tie", "path"),
        ] {
            assert_eq!(replay(&invalid), None);
        }
    }
}
