// Analysis-only Bellman solver. Tables and scoring come from the Python game.
#include <algorithm>
#include <array>
#include <atomic>
#include <bit>
#include <cmath>
#include <fstream>
#include <limits>
#include <stdexcept>
#include <thread>
#include <vector>

namespace {
constexpr int slots = 12, masks = 1 << slots, uppers = 64;
constexpr int bonus = 35, cutoff = 63, upper_slots = 6;
constexpr int stops = 210, rolls = 252, histograms = stops + rolls;
constexpr int faces = 6, max_target = 280, stride = max_target + 1;
constexpr double invalid = -std::numeric_limits<double>::infinity();

struct Turn {
    std::vector<double> record, value, outcomes;
    explicit Turn(int n)
        : record(rolls * n), value(rolls * n), outcomes(histograms * n) {}
};

struct Oracle {
    std::array<std::array<int, faces>, stops> extensions{};
    std::array<std::array<int, slots>, rolls> points{};
    std::array<int, rolls> weights{};
    std::array<std::vector<int>, rolls> holds{};
    std::array<std::vector<int>, 1 << upper_slots> upper_totals{};
    std::array<int, masks> max_points{};
    std::vector<double> means = std::vector<double>(masks * uppers);
    std::vector<double> tails = std::vector<double>(masks * uppers * stride);

    explicit Oracle(const char* path) {
        std::ifstream input(path);
        for (auto& ext : extensions)
            for (auto& id : ext) input >> id;
        for (int r = 0; r < rolls; ++r) {
            input >> weights[r];
            for (auto& score : points[r]) input >> score;
            int count = 0;
            input >> count;
            holds[r].resize(count);
            for (auto& hold : holds[r]) input >> hold;
        }
        for (auto& totals : upper_totals) {
            int count = 0;
            input >> count;
            totals.resize(count);
            for (auto& upper : totals) input >> upper;
        }
        if (!input) throw std::runtime_error("Could not read the game tables");
        for (int mask = 1; mask < masks; ++mask) {
            int category = std::countr_zero(static_cast<unsigned>(mask));
            int best = 0;
            for (const auto& p : points) best = std::max(best, p[category]);
            max_points[mask] = max_points[mask ^ (1 << category)] + best;
        }
    }

    static int card(int mask, int upper) { return mask * uppers + upper; }

    static int next_upper(int upper, int category, int score) {
        return category < upper_slots ? std::min(cutoff, upper + score) : upper;
    }

    static int immediate(int upper, int next, int score) {
        return score + (upper < cutoff && next == cutoff ? bonus : 0);
    }

    double read(int mask, int upper, int need) const {
        if (need < 0) return means[card(mask, upper)];
        if (need == 0) return 1.0;
        return tails[card(mask, upper) * stride + need];
    }

    // Cover all attainable future thresholds. Scores beyond the bound stay zero.
    int target_width(int mask, int upper) const {
        const int remaining_upper = max_points[mask & ((1 << upper_slots) - 1)];
        const bool can_earn_bonus = upper < cutoff && upper + remaining_upper >= cutoff;
        return std::min(max_target, max_points[mask] + (can_earn_bonus ? bonus : 0));
    }

    void fill_record(int mask, int upper, int width, bool tail, Turn& data) const {
        std::fill(data.record.begin(), data.record.end(), 0.0);
        for (unsigned open = mask; open; open &= open - 1) {
            const int c = std::countr_zero(open);
            const int next_mask = mask ^ (1 << c);
            for (int r = 0; r < rolls; ++r) {
                const int points_now = points[r][c];
                const int later_upper = next_upper(upper, c, points_now);
                const int gain = immediate(upper, later_upper, points_now);
                auto* dest = data.record.data() + r * width;
                const int next = card(next_mask, later_upper);
                if (!tail) {
                    dest[0] = std::max(dest[0], gain + means[next]);
                    continue;
                }
                std::fill_n(dest, std::min(width, gain), 1.0);
                if (gain < width) {
                    const auto* child = tails.data() + next * stride + 1;
                    for (int i = 0; i < width - gain; ++i)
                        dest[i + gain] = std::max(dest[i + gain], child[i]);
                }
            }
        }
    }

    void expand_holds(int width, Turn& data) const {
        std::copy(data.value.begin(), data.value.end(),
                  data.outcomes.begin() + stops * width);
        for (int h = stops - 1; h >= 0; --h) {
            std::array<const double*, faces> src;
            for (int face = 0; face < faces; ++face)
                src[face] = data.outcomes.data() + extensions[h][face] * width;
            auto* dest = data.outcomes.data() + h * width;
            for (int i = 0; i < width; ++i)
                dest[i] = (src[0][i] + src[1][i] + src[2][i] +
                           src[3][i] + src[4][i] + src[5][i]) / faces;
        }
    }

    void apply_holds(int width, Turn& data) const {
        std::copy(data.record.begin(), data.record.end(), data.value.begin());
        for (int r = 0; r < rolls; ++r) {
            auto* dest = data.value.data() + r * width;
            for (int h : holds[r]) {
                const auto* src = data.outcomes.data() + h * width;
                for (int i = 0; i < width; ++i) dest[i] = std::max(dest[i], src[i]);
            }
        }
    }

    void solve_card(int mask, int upper, bool tail) {
        const int width = tail ? target_width(mask, upper) : 1;
        thread_local Turn data(0);
        data.record.resize(rolls * width);
        data.value.resize(rolls * width);
        data.outcomes.resize(histograms * width);
        fill_record(mask, upper, width, tail, data);
        data.value = data.record;
        for (int r = 0; r < 2; ++r) {
            expand_holds(width, data);
            apply_holds(width, data);
        }
        if (tail) {
            auto* dest = tails.data() + card(mask, upper) * stride + 1;
            for (int r = 0; r < rolls; ++r)
                for (int i = 0; i < width; ++i)
                    dest[i] += weights[r] * data.value[r * width + i];
            for (int i = 0; i < width; ++i) dest[i] /= 7776;
        } else {
            double value = 0;
            for (int r = 0; r < rolls; ++r) value += weights[r] * data.value[r];
            means[card(mask, upper)] = value / 7776;
        }
    }

    void solve(bool tail, int threads) {
        for (int size = 1; size <= slots; ++size) {
            std::vector<std::array<int, 2>> jobs;
            for (unsigned mask = 1; mask < masks; ++mask) {
                if (std::popcount(mask) != size) continue;
                for (int upper : upper_totals[mask & ((1 << upper_slots) - 1)])
                    jobs.push_back({static_cast<int>(mask), upper});
            }
            std::atomic<std::size_t> index{0};
            auto worker = [&] {
                for (auto i = index.fetch_add(1); i < jobs.size(); i = index.fetch_add(1)) {
                    const auto [mask, upper] = jobs[i];
                    solve_card(mask, upper, tail);
                }
            };
            std::vector<std::jthread> pool;
            for (int i = 1; i < threads; ++i) pool.emplace_back(worker);
            worker();
        }
    }

    double one_record(int mask, int upper, int need, int r, int category) const {
        const int p = points[r][category];
        const int later_upper = next_upper(upper, category, p);
        const int gain = immediate(upper, later_upper, p);
        const int after = mask ^ (1 << category);
        if (need < 0) return gain + read(after, later_upper, -1);
        return read(after, later_upper, std::max(0, need - gain));
    }

    void actions(int mask, int upper, int need, int roll, int rerolls, double* out) const {
        std::fill_n(out, slots + stops, invalid);
        // Resolve constant-probability thresholds without recomputing all holds.
        const bool constant = need == 0 || need > target_width(mask, upper);
        if (constant) {
            const double value = need == 0 ? 1.0 : 0.0;
            for (int c = 0; c < slots; ++c) if (mask & (1 << c)) out[c] = value;
            if (rerolls) for (int h : holds[roll]) out[slots + h] = value;
            return;
        }
        for (int c = 0; c < slots; ++c)
            if (mask & (1 << c)) out[c] = one_record(mask, upper, need, roll, c);
        if (!rerolls) return;

        // Use the already solved next-turn state; only the current turn is expanded.
        Turn data(1);
        for (int r = 0; r < rolls; ++r) {
            double best = 0;
            for (unsigned open = mask; open; open &= open - 1)
                best = std::max(best, one_record(mask, upper, need, r, std::countr_zero(open)));
            data.record[r] = best;
        }
        data.value = data.record;
        expand_holds(1, data);
        if (rerolls == 2) {
            apply_holds(1, data);
            expand_holds(1, data);
        }
        for (int h : holds[roll]) out[slots + h] = data.outcomes[h];
    }

    int move(int mask, int upper, int need, int roll, int rerolls) const {
        std::array<double, slots + stops> values{};
        // When a target has been met or is impossible in this state, maximize mean.
        if (need == 0 || need > target_width(mask, upper)) need = -1;
        actions(mask, upper, need, roll, rerolls, values.data());
        auto best = std::max_element(values.begin(), values.end());
        if (need >= 0 && *best == 0.0) {
            actions(mask, upper, -1, roll, rerolls, values.data());
            best = std::max_element(values.begin(), values.end());
        }
        return static_cast<int>(best - values.begin());
    }
};
} // namespace

extern "C" {
Oracle* initialize(const char* path) {
    try { return new Oracle(path); }
    catch (...) { return nullptr; }
}
void solve(Oracle* oracle, int tail, int threads) { oracle->solve(tail != 0, threads); }
double start_value(Oracle* oracle, int mask, int upper, int need) {
    return oracle->read(mask, upper, need);
}
void action_values(Oracle* oracle, int mask, int upper, int need, int roll, int rerolls, double* out) {
    oracle->actions(mask, upper, need, roll, rerolls, out);
}
int choose_move(Oracle* oracle, int mask, int upper, int need, int roll, int rerolls) {
    return oracle->move(mask, upper, need, roll, rerolls);
}
void release(Oracle* oracle) { delete oracle; }
}
