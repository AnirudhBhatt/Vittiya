"""Causal graph structure, trigger parsing and scoring."""
import math

import causal


def test_graph_is_acyclic_and_ordered():
    order = causal.topo_order()
    assert len(order) == len(causal.NODES)
    position = {n: i for i, n in enumerate(order)}
    for src, dst, *_ in causal.EDGES:
        assert position[src] < position[dst], f"{src} must come before {dst}"


def test_every_edge_points_to_known_nodes():
    for src, dst, weight, lag, why in causal.EDGES:
        assert src in causal.NODES and dst in causal.NODES
        assert -3 <= weight <= 3 and lag >= 0 and why


def test_crude_target_sets_direction_and_size():
    [shock] = [s for s in causal.parse_triggers("crude spikes to $110") if s["node"] == "crude"]
    assert shock["direction"] == 1.0
    assert math.isclose(shock["magnitude"], 2.0)  # (110 - 80) / 15, capped at 2


def test_repo_cut_and_unchanged_policy():
    [shock] = causal.parse_triggers("RBI cuts repo by 50 bps")
    assert shock["node"] == "rbi_repo" and shock["direction"] == -1.0
    assert causal.parse_triggers("RBI keeps rates unchanged") == []


def test_rupee_fall_means_usdinr_rises():
    [shock] = causal.parse_triggers("rupee falls to a record low")
    assert shock["node"] == "usdinr" and shock["direction"] == 1.0


def test_propagation_is_damped_per_hop():
    shock = [{"node": "crude", "direction": 1.0, "magnitude": 1.0}]
    res = causal.propagate(shock)
    for child, (parent, contrib, *_rest) in ((c, p[0]) for c, p in res["parents"].items() if p and p[0][0] == "crude"):
        edge = next(e for e in causal.EDGES if e[0] == "crude" and e[1] == child)
        assert math.isclose(contrib, edge[2] * causal.HOP_DAMPING)


def test_crude_spike_hurts_aviation_and_scores_are_bounded():
    r = causal.simulate("crude spikes to $110")
    assert r["matched"]
    sectors = {s["id"]: s for s in r["sectors"]}
    assert sectors["s_aviation"]["direction"] == "DOWN"
    for key in ("impact", "risk", "opportunity"):
        assert 0 <= r["scores"][key] <= 100
    assert 0 < r["scores"]["confidence"] <= 1


def test_unknown_scenario_is_reported_not_guessed():
    r = causal.simulate("the cat sat on the mat")
    assert r["matched"] is False and r["drivers"]
