use chrono::{DateTime, Duration, Utc};

/// Standard FSRS-5 default 19 parameters.
pub const DEFAULT_WEIGHTS: [f64; 19] = [
    0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925,
    1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
];

pub const DEFAULT_RETENTION: f64 = 0.9;
pub const MAX_INTERVAL_DAYS: f64 = 36500.0;
const DECAY: f64 = -0.5;
const FACTOR: f64 = 19.0 / 81.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(i32)]
pub enum CardState {
    New = 0,
    Learning = 1,
    Review = 2,
    Relearning = 3,
}

impl CardState {
    pub fn from_i32(value: i32) -> Self {
        match value {
            1 => Self::Learning,
            2 => Self::Review,
            3 => Self::Relearning,
            _ => Self::New,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Rating {
    Again = 1,
    Hard = 2,
    Good = 3,
    Easy = 4,
}

impl Rating {
    pub fn from_u8(value: u8) -> Result<Self, String> {
        match value {
            1 => Ok(Self::Again),
            2 => Ok(Self::Hard),
            3 => Ok(Self::Good),
            4 => Ok(Self::Easy),
            _ => Err(format!("Invalid FSRS rating: {value} (expected 1..=4)")),
        }
    }

    pub fn as_f64(self) -> f64 {
        self as u8 as f64
    }
}

#[derive(Debug, Clone)]
pub struct FsrsCard {
    pub state: CardState,
    pub stability: f64,
    pub difficulty: f64,
    pub elapsed_days: f64,
    pub scheduled_days: f64,
    pub reps: i32,
    pub lapses: i32,
    pub due: DateTime<Utc>,
    pub last_review: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Copy)]
pub struct RatingPreviews {
    pub again_secs: i64,
    pub hard_secs: i64,
    pub good_secs: i64,
    pub easy_secs: i64,
}

fn clamp_difficulty(d: f64) -> f64 {
    if !d.is_finite() {
        return 5.0;
    }
    d.clamp(1.0, 10.0)
}

fn clamp_stability(s: f64) -> f64 {
    if !s.is_finite() || s <= 0.0 {
        return 0.1;
    }
    s.max(0.01)
}

fn init_stability(rating: Rating, w: &[f64; 19]) -> f64 {
    let idx = (rating as usize).saturating_sub(1).min(3);
    clamp_stability(w[idx])
}

fn init_difficulty(rating: Rating, w: &[f64; 19]) -> f64 {
    let g = rating.as_f64();
    let d = w[4] - (w[5] * (g - 1.0)).exp() + 1.0;
    clamp_difficulty(d)
}

fn forgetting_curve(elapsed_days: f64, stability: f64) -> f64 {
    if elapsed_days <= 0.0 {
        return 1.0;
    }
    let s = clamp_stability(stability);
    (1.0 + FACTOR * elapsed_days / s).powf(DECAY)
}

fn next_interval_days(stability: f64, desired_retention: f64) -> f64 {
    let r = desired_retention.clamp(0.7, 0.99);
    let s = clamp_stability(stability);
    let days = (s / FACTOR) * (r.powf(1.0 / DECAY) - 1.0);
    if !days.is_finite() {
        return 1.0;
    }
    days.clamp(1.0, MAX_INTERVAL_DAYS).round()
}

fn next_difficulty(d: f64, rating: Rating, w: &[f64; 19]) -> f64 {
    let delta_d = -w[6] * (rating.as_f64() - 3.0);
    let d_prime = d + delta_d * ((10.0 - d) / 9.0);
    // Mean reversion towards D0(Easy) = w[4]
    let d0_easy = init_difficulty(Rating::Easy, w);
    let reverted = w[7] * d0_easy + (1.0 - w[7]) * d_prime;
    clamp_difficulty(reverted)
}

fn short_term_stability(s: f64, rating: Rating, w: &[f64; 19]) -> f64 {
    let g = rating.as_f64();
    let s_inc = (w[17] * (g - 3.0 + w[18])).exp();
    clamp_stability(clamp_stability(s) * s_inc)
}

fn next_recall_stability(d: f64, s: f64, r: f64, rating: Rating, w: &[f64; 19]) -> f64 {
    let hard_penalty = if rating == Rating::Hard { w[15] } else { 1.0 };
    let easy_bonus = if rating == Rating::Easy { w[16] } else { 1.0 };
    let next = s
        * (w[8].exp()
            * (11.0 - d)
            * s.powf(-w[9])
            * ((w[10] * (1.0 - r)).exp() - 1.0)
            * hard_penalty
            * easy_bonus
            + 1.0);
    clamp_stability(next)
}

fn next_forget_stability(d: f64, s: f64, r: f64, w: &[f64; 19]) -> f64 {
    let next = w[11] * d.powf(-w[12]) * ((s + 1.0).powf(w[13]) - 1.0) * (w[14] * (1.0 - r)).exp();
    clamp_stability(next).min(s.max(0.01))
}

fn intra_day_step_secs(card: &FsrsCard, rating: Rating) -> i64 {
    match (card.state, rating) {
        (CardState::New, Rating::Again) => 60,
        (CardState::New, Rating::Hard) => 5 * 60,
        (CardState::New, Rating::Good) => 10 * 60,
        (CardState::Learning, Rating::Again) => 60,
        (CardState::Learning, Rating::Hard) => 10 * 60,
        (CardState::Relearning, Rating::Again) => 5 * 60,
        (CardState::Relearning, Rating::Hard) => 10 * 60,
        _ => 10 * 60,
    }
}

pub fn schedule(
    card: &FsrsCard,
    rating: Rating,
    now: DateTime<Utc>,
    desired_retention: f64,
) -> FsrsCard {
    let w = &DEFAULT_WEIGHTS;
    let retention = if desired_retention.is_finite() {
        desired_retention.clamp(0.7, 0.99)
    } else {
        DEFAULT_RETENTION
    };

    let elapsed_days = match card.last_review {
        Some(last) => ((now - last).num_seconds().max(0) as f64) / 86400.0,
        None => 0.0,
    };

    let reps = card.reps.saturating_add(1);
    let mut lapses = card.lapses;

    match card.state {
        CardState::New => {
            let s = init_stability(rating, w);
            let d = init_difficulty(rating, w);
            if rating == Rating::Easy {
                let days = next_interval_days(s, retention);
                return FsrsCard {
                    state: CardState::Review,
                    stability: s,
                    difficulty: d,
                    elapsed_days: 0.0,
                    scheduled_days: days,
                    reps,
                    lapses,
                    due: now + Duration::seconds((days * 86400.0) as i64),
                    last_review: Some(now),
                };
            }
            let secs = intra_day_step_secs(card, rating);
            FsrsCard {
                state: CardState::Learning,
                stability: s,
                difficulty: d,
                elapsed_days: 0.0,
                scheduled_days: (secs as f64) / 86400.0,
                reps,
                lapses,
                due: now + Duration::seconds(secs),
                last_review: Some(now),
            }
        }
        CardState::Learning | CardState::Relearning => {
            let d = next_difficulty(card.difficulty, rating, w);
            let s = if elapsed_days < 1.0 {
                short_term_stability(card.stability, rating, w)
            } else {
                let r = forgetting_curve(elapsed_days, card.stability);
                if rating == Rating::Again {
                    next_forget_stability(d, card.stability, r, w)
                } else {
                    next_recall_stability(d, card.stability, r, rating, w)
                }
            };

            match rating {
                Rating::Again | Rating::Hard => {
                    let secs = intra_day_step_secs(card, rating);
                    FsrsCard {
                        state: card.state,
                        stability: s,
                        difficulty: d,
                        elapsed_days,
                        scheduled_days: (secs as f64) / 86400.0,
                        reps,
                        lapses,
                        due: now + Duration::seconds(secs),
                        last_review: Some(now),
                    }
                }
                Rating::Good | Rating::Easy => {
                    let mut days = next_interval_days(s, retention);
                    if rating == Rating::Easy {
                        let good_s = if elapsed_days < 1.0 {
                            short_term_stability(card.stability, Rating::Good, w)
                        } else {
                            let r = forgetting_curve(elapsed_days, card.stability);
                            next_recall_stability(
                                next_difficulty(card.difficulty, Rating::Good, w),
                                card.stability,
                                r,
                                Rating::Good,
                                w,
                            )
                        };
                        let good_days = next_interval_days(good_s, retention);
                        days = days.max(good_days + 1.0).min(MAX_INTERVAL_DAYS);
                    }
                    FsrsCard {
                        state: CardState::Review,
                        stability: s,
                        difficulty: d,
                        elapsed_days,
                        scheduled_days: days,
                        reps,
                        lapses,
                        due: now + Duration::seconds((days * 86400.0) as i64),
                        last_review: Some(now),
                    }
                }
            }
        }
        CardState::Review => {
            let r = forgetting_curve(elapsed_days, card.stability);
            let d = next_difficulty(card.difficulty, rating, w);

            if rating == Rating::Again {
                lapses = lapses.saturating_add(1);
                let s = next_forget_stability(d, card.stability, r, w);
                let secs = intra_day_step_secs(
                    &FsrsCard {
                        state: CardState::Relearning,
                        ..card.clone()
                    },
                    Rating::Again,
                );
                return FsrsCard {
                    state: CardState::Relearning,
                    stability: s,
                    difficulty: d,
                    elapsed_days,
                    scheduled_days: (secs as f64) / 86400.0,
                    reps,
                    lapses,
                    due: now + Duration::seconds(secs),
                    last_review: Some(now),
                };
            }

            let s = if elapsed_days < 1.0 {
                short_term_stability(card.stability, rating, w)
            } else {
                next_recall_stability(d, card.stability, r, rating, w)
            };

            let hard_days = {
                let hs = if elapsed_days < 1.0 {
                    short_term_stability(card.stability, Rating::Hard, w)
                } else {
                    next_recall_stability(
                        next_difficulty(card.difficulty, Rating::Hard, w),
                        card.stability,
                        r,
                        Rating::Hard,
                        w,
                    )
                };
                next_interval_days(hs, retention)
            };
            let good_days = {
                let gs = if elapsed_days < 1.0 {
                    short_term_stability(card.stability, Rating::Good, w)
                } else {
                    next_recall_stability(
                        next_difficulty(card.difficulty, Rating::Good, w),
                        card.stability,
                        r,
                        Rating::Good,
                        w,
                    )
                };
                next_interval_days(gs, retention).max(hard_days)
            };

            let days = match rating {
                Rating::Hard => hard_days,
                Rating::Good => good_days,
                Rating::Easy => next_interval_days(s, retention)
                    .max(good_days + 1.0)
                    .min(MAX_INTERVAL_DAYS),
                Rating::Again => unreachable!(),
            };

            FsrsCard {
                state: CardState::Review,
                stability: s,
                difficulty: d,
                elapsed_days,
                scheduled_days: days,
                reps,
                lapses,
                due: now + Duration::seconds((days * 86400.0) as i64),
                last_review: Some(now),
            }
        }
    }
}

pub fn preview_intervals(
    card: &FsrsCard,
    now: DateTime<Utc>,
    desired_retention: f64,
) -> RatingPreviews {
    let again = schedule(card, Rating::Again, now, desired_retention);
    let hard = schedule(card, Rating::Hard, now, desired_retention);
    let good = schedule(card, Rating::Good, now, desired_retention);
    let easy = schedule(card, Rating::Easy, now, desired_retention);
    RatingPreviews {
        again_secs: (again.due - now).num_seconds().max(60),
        hard_secs: (hard.due - now).num_seconds().max(60),
        good_secs: (good.due - now).num_seconds().max(60),
        easy_secs: (easy.due - now).num_seconds().max(60),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn new_card(now: DateTime<Utc>) -> FsrsCard {
        FsrsCard {
            state: CardState::New,
            stability: 0.0,
            difficulty: 0.0,
            elapsed_days: 0.0,
            scheduled_days: 0.0,
            reps: 0,
            lapses: 0,
            due: now,
            last_review: None,
        }
    }

    #[test]
    fn initial_ratings_are_monotonic_and_finite() {
        let now = Utc::now();
        let card = new_card(now);
        let previews = preview_intervals(&card, now, DEFAULT_RETENTION);

        assert!(previews.again_secs < previews.hard_secs);
        assert!(previews.hard_secs <= previews.good_secs);
        assert!(previews.good_secs < previews.easy_secs);

        for rating in [Rating::Again, Rating::Hard, Rating::Good, Rating::Easy] {
            let next = schedule(&card, rating, now, DEFAULT_RETENTION);
            assert!(next.stability.is_finite() && next.stability > 0.0);
            assert!(next.difficulty.is_finite() && (1.0..=10.0).contains(&next.difficulty));
            assert_eq!(next.reps, 1);
        }
    }

    #[test]
    fn repeated_good_reviews_grow_stability_and_interval() {
        let mut now = Utc::now();
        let mut card = new_card(now);

        // First Good -> Learning (10m)
        card = schedule(&card, Rating::Good, now, DEFAULT_RETENTION);
        assert_eq!(card.state, CardState::Learning);

        // Graduate to Review
        now = card.due;
        card = schedule(&card, Rating::Good, now, DEFAULT_RETENTION);
        assert_eq!(card.state, CardState::Review);
        let first_interval = card.scheduled_days;

        // Subsequent Review Good should increase stability and interval
        now = card.due;
        card = schedule(&card, Rating::Good, now, DEFAULT_RETENTION);
        assert_eq!(card.state, CardState::Review);
        assert!(card.scheduled_days > first_interval);
    }

    #[test]
    fn lapse_transitions_review_to_relearning_and_increments_lapses() {
        let mut now = Utc::now();
        let mut card = new_card(now);
        card = schedule(&card, Rating::Easy, now, DEFAULT_RETENTION);
        assert_eq!(card.state, CardState::Review);
        let prev_stability = card.stability;

        now = card.due;
        card = schedule(&card, Rating::Again, now, DEFAULT_RETENTION);
        assert_eq!(card.state, CardState::Relearning);
        assert_eq!(card.lapses, 1);
        assert!(card.stability <= prev_stability);
    }

    #[test]
    fn forgetting_curve_is_bounded_between_zero_and_one() {
        assert!((forgetting_curve(0.0, 5.0) - 1.0).abs() < 1e-9);
        let r = forgetting_curve(10.0, 10.0);
        assert!(r > 0.0 && r < 1.0);
        assert!(forgetting_curve(100000.0, 1.0) > 0.0);
    }
}
