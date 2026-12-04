"""Write app/style.json: a MapLibre style modelled on Ryan Clark's Mapbox style,
rebuilt on open data (Protomaps/OSM basemap, AWS terrain) so it can run offline.

Source URLs contain __BASE__, which app.js replaces with the app's own URL.
Usage: python make_style.py unit-definitions.csv ../app/style.json
"""
import csv
import json
import sys

units = list(csv.DictReader(open(sys.argv[1])))
color_match = ["match", ["get", "unit"]]
for u in units:
    color_match += [u["unit"], u["color"]]
color_match.append("#cccccc")

INK = "#1a1a1a"
FAULTS = ["2.1.1", "2.1.3", "2.1.7", "2.2.1", "2.2.3", "2.2.7", "2.8.1", "2.8.3", "2.8.7"]
contact_opacity = ["interpolate", ["linear"], ["zoom"], 10.5, 0, 12, 0.55, 13, 0.9]
fault_width = ["interpolate", ["linear"], ["zoom"], 8, 0.6, 11, 1.1, 15, 2]
contact_width = ["interpolate", ["linear"], ["zoom"], 11, 0.4, 15, 0.9]


def fgdc(*codes):
    return ["in", ["get", "fgdc"], ["literal", list(codes)]]


def contact(id_, flt, dash=None):
    paint = {"line-color": INK, "line-width": contact_width, "line-opacity": contact_opacity}
    if dash:
        paint["line-dasharray"] = dash
    return {"id": id_, "type": "line", "source": "geology", "source-layer": "geolines", "minzoom": 10.5,
            "filter": flt, "layout": {"line-join": "round"}, "paint": paint}


def fault(id_, codes, dash=None, width=fault_width):
    paint = {"line-color": INK, "line-width": width}
    if dash:
        paint["line-dasharray"] = dash
    return {"id": id_, "type": "line", "source": "geology", "source-layer": "geolines",
            "filter": fgdc(*codes), "layout": {"line-join": "round"}, "paint": paint}


name = ["coalesce", ["get", "name:en"], ["get", "name"]]

layers = [
    {"id": "background", "type": "background", "paint": {"background-color": "#efe9df"}},
    # --- basemap underlay ---
    {"id": "earth", "type": "fill", "source": "basemap", "source-layer": "earth",
     "paint": {"fill-color": "#efe9df"}},
    # --- geology ---
    {"id": "geopolys", "type": "fill", "source": "geology", "source-layer": "geopolys",
     "paint": {"fill-color": color_match, "fill-opacity": 0.9, "fill-antialias": False}},
    {"id": "hillshade", "type": "hillshade", "source": "terrain",
     "paint": {"hillshade-exaggeration": 0.55, "hillshade-shadow-color": "rgba(0,0,0,0.55)",
               "hillshade-highlight-color": "rgba(255,255,255,0.15)",
               "hillshade-accent-color": "rgba(0,0,0,0.25)", "hillshade-illumination-direction": 315}},
    # --- water ---
    {"id": "water", "type": "fill", "source": "basemap", "source-layer": "water",
     "filter": ["==", ["geometry-type"], "Polygon"],
     "paint": {"fill-color": "#7fb6d6", "fill-opacity": 0.85}},
    {"id": "waterway", "type": "line", "source": "basemap", "source-layer": "water",
     "filter": ["all", ["==", ["geometry-type"], "LineString"], ["in", ["get", "kind"], ["literal", ["river", "canal"]]]],
     "paint": {"line-color": "#5c9cc4", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1, 14, 3]}},
    {"id": "stream", "type": "line", "source": "basemap", "source-layer": "water", "minzoom": 12,
     "filter": ["all", ["==", ["geometry-type"], "LineString"], ["==", ["get", "kind"], "stream"]],
     "paint": {"line-color": "#5c9cc4", "line-width": 0.8, "line-opacity": 0.7}},
    # --- geologic lines (contacts and faults) ---
    contact("contact", ["!", ["in", ["coalesce", ["get", "fgdc"], ""], ["literal", FAULTS]]]),
    fault("fault", ["2.1.1"]),
    fault("fault-approx", ["2.1.3"], [6, 2]),
    fault("fault-concealed", ["2.1.7"], [1, 2]),
    fault("normal-fault", ["2.2.1"]),
    fault("normal-fault-approx", ["2.2.3"], [6, 2]),
    fault("normal-fault-concealed", ["2.2.7"], [1, 2]),
    fault("reverse-fault", ["2.8.1", "2.8.3", "2.8.7"],
          width=["interpolate", ["linear"], ["zoom"], 8, 1, 15, 2.6]),
    {"id": "normal-fault-ball", "type": "symbol", "source": "geology", "source-layer": "geolines",
     "minzoom": 12.5, "filter": fgdc("2.2.1", "2.2.3", "2.2.7"),
     "layout": {"icon-image": "ball-bar", "symbol-placement": "line", "symbol-spacing": 70,
                "icon-offset": [0, -4], "icon-allow-overlap": True, "icon-ignore-placement": True}},
    # selected-unit outline (filter set at runtime)
    {"id": "selected-unit", "type": "line", "source": "geology", "source-layer": "geopolys",
     "filter": ["==", ["get", "unit"], "__none__"],
     "paint": {"line-color": "#ffde00", "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1.5, 14, 3.5]}},
    # --- roads & trails ---
    {"id": "trails", "type": "line", "source": "basemap", "source-layer": "roads", "minzoom": 11,
     "filter": ["==", ["get", "kind"], "path"],
     "paint": {"line-color": "#7a3b12", "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.8, 15, 1.8],
               "line-dasharray": [3, 1.5]}},
    {"id": "roads-minor", "type": "line", "source": "basemap", "source-layer": "roads", "minzoom": 11,
     "filter": ["in", ["get", "kind"], ["literal", ["minor_road", "other"]]],
     "paint": {"line-color": "#6b6b6b", "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.5, 15, 1.6]}},
    {"id": "roads-major-case", "type": "line", "source": "basemap", "source-layer": "roads",
     "filter": ["in", ["get", "kind"], ["literal", ["highway", "major_road"]]],
     "paint": {"line-color": "#444", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.6, 15, 5]}},
    {"id": "roads-major", "type": "line", "source": "basemap", "source-layer": "roads",
     "filter": ["in", ["get", "kind"], ["literal", ["highway", "major_road"]]],
     "paint": {"line-color": "#fff6d8", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.8, 15, 3]}},
    # --- labels ---
    {"id": "geolabels", "type": "symbol", "source": "geology", "source-layer": "geolabels", "minzoom": 10.5,
     "layout": {"text-field": ["get", "unit"], "text-font": ["FGDCGeoAge Regular"],
                "text-size": ["interpolate", ["linear"], ["zoom"], 11, 10, 15, 14],
                "symbol-sort-key": ["-", 0, ["get", "area"]], "text-padding": 6},
     "paint": {"text-color": "#222", "text-halo-color": "rgba(255,255,255,0.75)", "text-halo-width": 1.2}},
    {"id": "trail-labels", "type": "symbol", "source": "basemap", "source-layer": "roads", "minzoom": 13,
     "filter": ["all", ["==", ["get", "kind"], "path"], ["has", "name"]],
     "layout": {"symbol-placement": "line", "text-field": name, "text-font": ["Noto Sans Italic"], "text-size": 11},
     "paint": {"text-color": "#7a3b12", "text-halo-color": "#fff", "text-halo-width": 1.2}},
    {"id": "water-labels", "type": "symbol", "source": "basemap", "source-layer": "water", "minzoom": 10,
     "filter": ["all", ["==", ["geometry-type"], "LineString"], ["has", "name"],
                ["any", ["==", ["get", "kind"], "river"], [">=", ["zoom"], 13]]],
     "layout": {"symbol-placement": "line", "text-field": name, "text-font": ["Noto Sans Italic"],
                "text-size": ["interpolate", ["linear"], ["zoom"], 10, 11, 14, 13], "symbol-spacing": 400},
     "paint": {"text-color": "#1d5d8a", "text-halo-color": "rgba(255,255,255,0.85)", "text-halo-width": 1.4}},
    {"id": "peaks", "type": "symbol", "source": "basemap", "source-layer": "pois", "minzoom": 11,
     "filter": ["all", ["in", ["get", "kind"], ["literal", ["peak", "viewpoint", "cliff", "saddle"]]], ["has", "name"]],
     "layout": {"icon-image": "peak", "text-field": name, "text-font": ["Noto Sans Medium"],
                "text-size": ["interpolate", ["linear"], ["zoom"], 11, 10, 15, 13],
                "text-anchor": "left", "text-offset": [0.6, 0], "text-optional": True},
     "paint": {"text-color": "#3a2a1a", "text-halo-color": "rgba(255,255,255,0.85)", "text-halo-width": 1.4}},
    {"id": "places", "type": "symbol", "source": "basemap", "source-layer": "places",
     "filter": ["in", ["get", "kind"], ["literal", ["locality", "neighbourhood", "macrohood"]]],
     "layout": {"text-field": name, "text-font": ["Noto Sans Medium"],
                "text-size": ["interpolate", ["linear"], ["zoom"], 8, 11, 14, 15]},
     "paint": {"text-color": "#111", "text-halo-color": "rgba(255,255,255,0.9)", "text-halo-width": 1.6}},
]

style = {
    "version": 8,
    "name": "Grand Canyon Geology (offline)",
    "glyphs": "__BASE__fonts/{fontstack}/{range}.pbf",
    "sources": {
        "geology": {"type": "vector", "url": "pmtiles://__BASE__data/geology.pmtiles",
                    "attribution": "Geologic map compiled by <a href=\"https://github.com/rclark/grand-canyon-geology\" target=\"_blank\">Ryan Clark</a> from USGS maps by G. Billingsley et al."},
        "basemap": {"type": "vector", "url": "pmtiles://__BASE__data/basemap.pmtiles",
                    "attribution": "© OpenStreetMap contributors · Protomaps"},
        "terrain": {"type": "raster-dem", "url": "pmtiles://__BASE__data/terrain.pmtiles", "encoding": "terrarium",
                    "tileSize": 256, "attribution": "Terrain: Mapzen/AWS Open Data"},
    },
    "layers": layers,
}
json.dump(style, open(sys.argv[2], "w"), indent=1)
print("wrote", sys.argv[2], len(layers), "layers")
