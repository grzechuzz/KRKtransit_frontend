"""Run python scripts/generate_stats_network.py <directory with GTFS_KRK_{A,M,T}.zip>."""
import csv
import io
import math
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

OUTPUT = Path(__file__).resolve().parents[1] / "src/assets/stats-network.svg"
GRID_METRES = 14
LAT, LON = 50.061, 19.938
MODES = {"3": "bus", "0": "tram", "900": "tram"}


def rows(archive, name):
    with archive.open(name + ".txt") as raw:
        yield from csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig"))


def project(lat, lon):
    # Local metric grid around central Kraków. Snap nearby points before merging.
    return (
        round((lon - LON) * 111320 * math.cos(math.radians(LAT)) / GRID_METRES),
        round((LAT - lat) * 111200 / GRID_METRES),
    )


def collect(source, edges):
    with zipfile.ZipFile(source) as archive:
        routes = {r["route_id"]: MODES[r["route_type"]] for r in rows(archive, "routes")}
        trips = {(r["shape_id"], routes[r["route_id"]]) for r in rows(archive, "trips")}
        shapes = defaultdict(list)
        for r in rows(archive, "shapes"):
            point = project(float(r["shape_pt_lat"]), float(r["shape_pt_lon"]))
            shapes[r["shape_id"]].append((int(r["shape_pt_sequence"]), point))
        for key, mode in trips:
            points = sorted(shapes[key])
            if not points:
                raise ValueError(f"Missing shape {key} in {source}")
            for (_, a), (_, b) in zip(points, points[1:]):
                if a != b:
                    edges[mode].add((min(a, b), max(a, b)))


def chains(segments):
    """Walk each undirected edge once, preserving junctions and closed loops."""
    neighbors = defaultdict(set)
    for a, b in segments:
        neighbors[a].add(b)
        neighbors[b].add(a)
    junctions = {p for p in neighbors if len(neighbors[p]) != 2}
    for start in sorted(neighbors, key=lambda p: (p not in junctions, p)):
        while neighbors[start]:
            path = [start]
            while neighbors[path[-1]]:
                a = path[-1]
                b = min(neighbors[a])
                neighbors[a].remove(b)
                neighbors[b].remove(a)
                path.append(b)
                if b in junctions:
                    break
            yield path


def simplify(path):
    """Douglas-Peucker simplification with a 16 metre tolerance."""
    if len(path) < 3:
        return path
    x, y = path[0]
    dx, dy = path[-1][0] - x, path[-1][1] - y
    norm = dx * dx + dy * dy or 1
    best = (16 / GRID_METRES) ** 2
    split = None
    for i, (u, v) in enumerate(path[1:-1], 1):
        u, v = u - x, v - y
        t = max(0, min(1, (u * dx + v * dy) / norm))
        distance = (u - t * dx) ** 2 + (v - t * dy) ** 2
        if distance > best:
            best, split = distance, i
    if split is None:
        return [path[0], path[-1]]
    return simplify(path[:split + 1])[:-1] + simplify(path[split:])


def layer(mode, edges):
    paths = []
    for chain in chains(edges):
        points = simplify(chain)
        if len(points) == 2 and points[0] == points[-1]:
            continue
        xs, ys = zip(*points)
        if max(xs) < -716 or min(xs) > 708 or max(ys) < -433 or min(ys) > 707:
            continue
        paths.append("M" + " ".join(f"{x},{y}" for x, y in points))
    return f'<path id="{mode}" vector-effect="non-scaling-stroke" d="{"".join(paths)}"/>'


def generate(directory):
    edges = {"bus": set(), "tram": set()}
    for source in "AMT":
        collect(directory / f"GTFS_KRK_{source}.zip", edges)
    # Sukiennice (-4, -5) at 50% x 37.5% of the viewBox.
    svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="-714 -431 1420 1136" fill="none" stroke="white" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">
<title>Kraków – sieć komunikacyjna</title>
<desc>GTFS: ZTP w Krakowie, https://gtfs.ztp.krakow.pl/ — CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ . Uproszczone i połączone przebiegi tras.</desc>
"""
    svg += "\n".join(layer(mode, data) for mode, data in edges.items())
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(svg + "\n</svg>\n", encoding="utf-8")


if __name__ == "__main__":
    generate(Path(sys.argv[1]))
