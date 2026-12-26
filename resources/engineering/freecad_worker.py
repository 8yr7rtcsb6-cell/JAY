"""JAY's FreeCAD worker. FreeCAD runs it once per job, without a window, in an empty folder.

It reads `job.json`, which JAY has checked, and writes `result.json` next to it. A job is only
data: every step is looked up in a table here, and no text from a job is ever run.
Lengths are millimetres, angles are degrees, Z points up.
"""

import array
import json
import math
import os
import sys

sys.path.insert(0, os.getcwd())
import guard  # noqa: E402

import FreeCAD as App  # noqa: E402
import Part  # noqa: E402

V = App.Vector
TINY = 1e-6
MOST_FACES = 30000
MOST_TRIANGLES = 2000000


class Refused(Exception):
    """A step that can't be done. JAY has a sentence for each code."""

    def __init__(self, code, **where):
        super().__init__(code)
        self.code = code
        self.where = where


# Profiles: flat outlines, drawn with u to the right and v upwards.

def outline(profile):
    """The outline as pieces: ('line', a, b), ('arc', a, middle, b) or ('circle', centre, radius)."""
    x, y = profile.get("at", [0, 0])
    kind = profile["kind"]
    if kind == "circle":
        return [("circle", (x, y), profile["diameter"] / 2)]
    if kind == "path":
        points = [(x + u, y + v) for u, v in profile["points"]]
    elif kind == "polygon":
        sides = profile["sides"]
        radius = profile["across"] / 2 / math.cos(math.pi / sides)
        # A flat side points down, so hexagons lie the way they do on paper.
        turn = -math.pi / 2 + math.pi / sides
        points = [(x + radius * math.cos(turn + 2 * math.pi * n / sides), y + radius * math.sin(turn + 2 * math.pi * n / sides)) for n in range(sides)]
    else:
        width, height = profile["width"], profile["height"]
        corner = profile.get("corner", 0)
        if kind == "slot":
            if width <= height + TINY:
                raise Refused("slot-too-short")
            corner = height / 2
        if corner > min(width, height) / 2 + TINY:
            raise Refused("corner-too-large")
        return rounded(x, y, width / 2, height / 2, min(corner, min(width, height) / 2))
    return [("line", a, b) for a, b in zip(points, points[1:] + points[:1]) if math.dist(a, b) > TINY]


def rounded(x, y, w, h, r):
    if r < TINY:
        points = [(x - w, y - h), (x + w, y - h), (x + w, y + h), (x - w, y + h)]
        return [("line", a, b) for a, b in zip(points, points[1:] + points[:1])]
    pieces = []
    k = r * (1 - math.sqrt(0.5))
    corners = [
        ((x + w - r, y - h), (x + w - k, y - h + k), (x + w, y - h + r)),
        ((x + w, y + h - r), (x + w - k, y + h - k), (x + w - r, y + h)),
        ((x - w + r, y + h), (x - w + k, y + h - k), (x - w, y + h - r)),
        ((x - w, y - h + r), (x - w + k, y - h + k), (x - w + r, y - h)),
    ]
    last = corners[-1][2]
    for start, middle, end in corners:
        if math.dist(last, start) > TINY:
            pieces.append(("line", last, start))
        pieces.append(("arc", start, middle, end))
        last = end
    return pieces


def face_of(profile, place, normal):
    """`place` turns (u, v) into a point in space."""
    edges = []
    for piece in outline(profile):
        if piece[0] == "circle":
            edges.append(Part.makeCircle(piece[2], place(*piece[1]), normal))
        elif piece[0] == "arc":
            edges.append(Part.Arc(*(place(*point) for point in piece[1:])).toShape())
        else:
            edges.append(Part.makeLine(place(*piece[1]), place(*piece[2])))
    try:
        wire = Part.Wire(edges)
        face = Part.Face(wire)
    except Exception:
        raise Refused("profile-crosses")
    if not wire.isClosed() or not face.isValid() or face.Area < TINY:
        raise Refused("profile-crosses")
    return face


PLANES = {
    "top": (lambda u, v, w: V(u, v, w), V(0, 0, 1)),
    "front": (lambda u, v, w: V(u, w, v), V(0, 1, 0)),
    "right": (lambda u, v, w: V(w, u, v), V(1, 0, 0)),
}

# (distance from the axis, place along it) to a point
AXES = {
    "x": (lambda r, a: V(a, 0, r), V(1, 0, 0), V(0, 1, 0)),
    "y": (lambda r, a: V(r, a, 0), V(0, 1, 0), V(0, 0, 1)),
    "z": (lambda r, a: V(r, 0, a), V(0, 0, 1), V(0, 1, 0)),
}


# Features. Each takes the shape so far and returns the next one.

def merged(shape, tool, mode):
    if mode == "add":
        if shape is None:
            return tool
        result = shape.fuse(tool)
    else:
        if shape is None:
            raise Refused("nothing-there")
        result = shape.cut(tool) if mode == "cut" else shape.common(tool)
    if result.Volume < TINY:
        raise Refused("nothing-left")
    if mode == "cut" and abs(result.Volume - shape.Volume) < TINY:
        raise Refused("misses")
    try:
        # Two walls in one plane become one wall, as if it had been drawn that way.
        cleaner = result.removeSplitter()
        if cleaner.isValid() and abs(cleaner.Volume - result.Volume) < max(TINY, result.Volume * TINY):
            result = cleaner
    except Exception:
        pass
    return result


def extrude(shape, step, context):
    place, normal = PLANES[step["plane"]]
    distance = step["distance"]
    start = step.get("offset", 0) - (distance / 2 if step.get("both") else 0)
    face = face_of(step["profile"], lambda u, v: place(u, v, start), normal)
    return merged(shape, face.extrude(normal * distance), step["mode"])


def revolve(shape, step, context):
    place, axis, normal = AXES[step["axis"]]
    for piece in outline(step["profile"]):
        nearest = piece[1][0] - piece[2] if piece[0] == "circle" else min(point[0] for point in piece[1:])
        if nearest < -TINY:
            raise Refused("crosses-axis")
    body = face_of(step["profile"], place, normal).revolve(V(0, 0, 0), axis, step["angle"])
    if body.Volume < 0:
        body.reverse()
    return merged(shape, body, step["mode"])


# Where a tool comes from, and how (u, v) on that side becomes a point.
SIDES = {
    "top": (V(0, 0, 1), lambda box, u, v: V(u, v, box.ZMax)),
    "bottom": (V(0, 0, -1), lambda box, u, v: V(u, v, box.ZMin)),
    "front": (V(0, -1, 0), lambda box, u, v: V(u, box.YMin, v)),
    "back": (V(0, 1, 0), lambda box, u, v: V(u, box.YMax, v)),
    "left": (V(-1, 0, 0), lambda box, u, v: V(box.XMin, u, v)),
    "right": (V(1, 0, 0), lambda box, u, v: V(box.XMax, u, v)),
}


def hole(shape, step, context):
    if shape is None:
        raise Refused("nothing-there")
    out, spot = SIDES[step["side"]]
    box = shape.BoundBox
    through = box.DiagonalLength + 1
    radius = step["diameter"] / 2
    head = step.get("head", "plain")
    wide = step.get("headDiameter", 0) / 2
    if head != "plain" and wide <= radius + TINY:
        raise Refused("head-too-small")
    tool = None
    for u, v in step["points"]:
        outside = spot(box, u, v)
        ray = Part.makeLine(outside + out, outside - out * through)
        touched = [vertex.Point for vertex in shape.common(ray).Vertexes]
        # Nothing on the middle line means there is a hole already, which this one makes larger.
        surface = min(touched, key=lambda point: point.distanceToPoint(outside + out)) if touched else outside
        above = max(0, (outside - surface).dot(out)) + 1
        depth = step["depth"] if step.get("depth") is not None else through
        drill = Part.makeCylinder(radius, depth + above, surface + out * above, out * -1)
        if head == "counterbore":
            drill = drill.fuse(Part.makeCylinder(wide, step["headDepth"] + above, surface + out * above, out * -1))
        elif head == "countersink":
            drill = drill.fuse(Part.makeCylinder(wide, above, surface + out * above, out * -1))
            drill = drill.fuse(Part.makeCone(wide, radius, wide - radius, surface, out * -1))
        if abs(shape.common(drill).Volume) < TINY:
            raise Refused("hole-misses", at=[u, v])
        tool = drill if tool is None else tool.fuse(drill)
    return merged(shape, tool, "cut")


def middle_of(edge):
    return edge.valueAt((edge.FirstParameter + edge.LastParameter) / 2)


def sharp_edges(shape):
    """Edges with a corner. Where two faces meet smoothly there is nothing to round."""
    around = {}
    for face in shape.Faces:
        for edge in face.Edges:
            around.setdefault(edge.hashCode(), []).append((face, edge))
    found = []
    for pairs in around.values():
        faces = [face for face, _ in pairs]
        edge = pairs[0][1]
        if edge.Degenerated or len(faces) != 2 or faces[0].isSame(faces[1]):
            continue
        point = middle_of(edge)
        normals = [face.normalAt(*face.Surface.parameter(point)) for face in faces]
        if normals[0].getAngle(normals[1]) > math.radians(1):
            found.append(edge)
    return found


def is_upright(edge):
    return isinstance(edge.Curve, (Part.Line, Part.LineSegment)) and abs(abs(edge.tangentAt(edge.FirstParameter).z) - 1) < 1e-6


def chosen_edges(shape, step):
    edges = sharp_edges(shape)
    where = step["edges"]
    box = box_of(shape)
    if where == "picked":
        chosen = []
        for spot in step["near"]:
            point = V(*spot)
            # An edge that became shorter or longer since still runs through the same place.
            dot = Part.Vertex(point)
            close = [edge for edge in edges if edge.distToShape(dot)[0] < 0.05]
            if not close:
                raise Refused("edge-gone")
            best = min(close, key=lambda edge: middle_of(edge).distanceToPoint(point))
            if not any(best.isSame(edge) for edge in chosen):
                chosen.append(best)
        return chosen
    if where == "vertical":
        edges = [edge for edge in edges if is_upright(edge)]
    elif where == "top":
        edges = [edge for edge in edges if box_of(edge).ZMin > box.ZMax - 1e-4]
    elif where == "bottom":
        edges = [edge for edge in edges if box_of(edge).ZMax < box.ZMin + 1e-4]
    if not edges:
        raise Refused("no-edges")
    return edges


def rounding(cut):
    def run(shape, step, context):
        if shape is None:
            raise Refused("nothing-there")
        edges = chosen_edges(shape, step)
        try:
            result = shape.makeChamfer(step["size"], edges) if cut else shape.makeFillet(step["size"], edges)
        except Exception:
            raise Refused("size-too-large")
        if not result.isValid() or result.Volume < TINY or abs(result.Volume - shape.Volume) < 1e-9:
            raise Refused("size-too-large")
        return result

    return run


def combine(shape, step, context):
    build, own, parts = context
    other = parts.get(step["part"])
    if other is None:
        raise Refused("part-gone")
    tool = build(other).copy()
    tool.Placement = placement_of(own).inverse().multiply(placement_of(other))
    return merged(shape, tool, step["mode"])


def body(shape, step, context):
    loaded = Part.Shape()
    loaded.importBrep(step["file"])
    if loaded.isNull():
        raise Refused("damaged")
    return merged(shape, loaded, step["mode"])


FEATURES = {
    "extrude": extrude,
    "revolve": revolve,
    "hole": hole,
    "fillet": rounding(False),
    "chamfer": rounding(True),
    "combine": combine,
    "body": body,
}


def box_of(shape):
    """The exact extent. The plain one is too large for curves, and too small once a shape is meshed."""
    return shape.optimalBoundingBox(False, False)


def placement_of(part):
    x, y, z = part["rotation"]
    return App.Placement(V(*part["position"]), App.Rotation(z, y, x))


def build_all(design):
    """Every part that shows, as (part, shape in its place)."""
    parts = {part["id"]: part for part in design["parts"]}
    done = {}
    running = []

    def build(part):
        name = part["id"]
        if name in done:
            return done[name]
        if name in running:
            raise Refused("circle")
        running.append(name)
        shape = None
        for index, step in enumerate(part["features"]):
            try:
                shape = FEATURES[step["do"]](shape, step, (build, part, parts))
                if not shape.isValid():
                    shape.fix(1e-6, 1e-6, 1e-4)
                    if not shape.isValid():
                        raise Refused("invalid")
            except Refused as refusal:
                refusal.where.setdefault("part", name)
                refusal.where.setdefault("step", index)
                raise
            except Exception:
                raise Refused("failed", part=name, step=index)
        running.pop()
        done[name] = shape
        return shape

    shown = []
    for part in design["parts"]:
        if not part["shown"] or not part["features"]:
            continue
        shape = build(part).copy()
        shape.Placement = placement_of(part)
        shape.translate(V(*part.get("shift", [0, 0, 0])))
        shown.append((part, shape))
    if not shown:
        raise Refused("empty")
    return shown


def whole_box(shown):
    box = App.BoundBox()
    for _, shape in shown:
        box.add(box_of(shape))
    return box


def cut_open(shown, cut):
    """Takes away what lies in front of a plane."""
    box = whole_box(shown)
    axis = "xyz".index(cut["axis"])
    low = [box.XMin - 1, box.YMin - 1, box.ZMin - 1]
    high = [box.XMax + 1, box.YMax + 1, box.ZMax + 1]
    if not low[axis] + 1 < cut["at"] < high[axis] - 1:
        raise Refused("section-misses")
    if cut.get("flip"):
        high[axis] = cut["at"]
    else:
        low[axis] = cut["at"]
    block = Part.makeBox(*(b - a for a, b in zip(low, high)), V(*low))
    result = []
    for part, shape in shown:
        rest = shape.cut(block)
        if rest.Volume > TINY:
            result.append((part, rest))
    return result


def is_cut_face(face, cut):
    if not cut or not isinstance(face.Surface, Part.Plane):
        return False
    box = box_of(face)
    low, high = {"x": (box.XMin, box.XMax), "y": (box.YMin, box.YMax), "z": (box.ZMin, box.ZMax)}[cut["axis"]]
    return abs(low - cut["at"]) < 1e-4 and abs(high - cut["at"]) < 1e-4


# Results

def numbers(vector):
    return [vector.x, vector.y, vector.z]


def face_facts(face, cut):
    surface = face.Surface
    facts = {"kind": "other", "area": face.Area, "middle": numbers(face.CenterOfMass)}
    if isinstance(surface, Part.Plane):
        facts.update(kind="plane", direction=numbers(face.normalAt(0, 0)))
    elif isinstance(surface, Part.Cylinder):
        facts.update(kind="cylinder", radius=surface.Radius, direction=numbers(surface.Axis), center=numbers(surface.Center))
    elif isinstance(surface, Part.Cone):
        facts.update(kind="cone", direction=numbers(surface.Axis))
    elif isinstance(surface, Part.Sphere):
        facts.update(kind="sphere", radius=surface.Radius, center=numbers(surface.Center))
    elif isinstance(surface, Part.Toroid):
        facts.update(kind="torus", radius=surface.MinorRadius)
    if is_cut_face(face, cut):
        facts["cut"] = True
    return facts


def edge_facts(edge):
    facts = {"kind": "other", "length": edge.Length, "middle": numbers(middle_of(edge))}
    curve = edge.Curve
    if isinstance(curve, (Part.Line, Part.LineSegment)):
        facts.update(kind="line", direction=numbers(edge.tangentAt(edge.FirstParameter)))
    elif isinstance(curve, Part.Circle):
        facts.update(kind="circle", radius=curve.Radius, center=numbers(curve.Center), direction=numbers(curve.Axis))
    return facts


def points_of(edge, fine):
    if isinstance(edge.Curve, (Part.Line, Part.LineSegment)):
        return [edge.valueAt(edge.FirstParameter), edge.valueAt(edge.LastParameter)]
    if isinstance(edge.Curve, Part.Circle):
        steps = max(3, math.ceil((edge.LastParameter - edge.FirstParameter) / (math.pi / 32)) + 1)
        return edge.discretize(steps)
    return edge.discretize(Deflection=fine)


class Buffers:
    """Points and corners of all parts in one file, because JSON would be many times larger."""

    def __init__(self):
        self.points = array.array("f")
        self.corners = array.array("I")
        self.lines = array.array("f")

    def write(self):
        with open("result.bin", "wb") as file:
            for part in (self.points, self.corners, self.lines):
                if sys.byteorder == "big":
                    part.byteswap()
                part.tofile(file)
        return [len(self.points), len(self.corners), len(self.lines)]


def draw(shown, cut):
    import MeshPart

    size = whole_box(shown).DiagonalLength
    fine = max(0.005, size * 0.0004)
    if sum(len(shape.Faces) for _, shape in shown) > MOST_FACES:
        raise Refused("too-detailed")
    buffers = Buffers()
    parts = []
    for part, shape in shown:
        box = box_of(shape)
        # Leaves its triangles on the shape, where every face can pick up its own. That way
        # neighbours share their corners and the model is closed.
        MeshPart.meshFromShape(Shape=shape, LinearDeflection=fine, AngularDeflection=0.25, Relative=False)
        faces = []
        first = len(buffers.points) // 3
        for face in shape.Faces:
            points, triangles = face.tessellate(fine * 1000)
            offset = len(buffers.points) // 3 - first
            for point in points:
                buffers.points.extend((point.x, point.y, point.z))
            for triangle in triangles:
                buffers.corners.extend(corner + offset for corner in triangle)
            faces.append({**face_facts(face, cut), "corners": len(triangles) * 3})
        if len(buffers.corners) > MOST_TRIANGLES * 3:
            raise Refused("too-detailed")
        edges = []
        for edge in shape.Edges:
            if edge.Degenerated:
                points = []
            else:
                points = points_of(edge, fine)
            for point in points:
                buffers.lines.extend((point.x, point.y, point.z))
            edges.append({**(edge_facts(edge) if points else {"kind": "other", "length": 0, "middle": [0, 0, 0]}), "points": len(points)})
        parts.append({
            "id": part["id"],
            "points": len(buffers.points) // 3 - first,
            "faces": faces,
            "edges": edges,
            "volume": shape.Volume,
            "area": shape.Area,
            "center": numbers(shape.CenterOfMass if hasattr(shape, "CenterOfMass") else shape.CenterOfGravity),
            "min": [box.XMin, box.YMin, box.ZMin],
            "max": [box.XMax, box.YMax, box.ZMax],
            "solids": len(shape.Solids),
        })
    return {"parts": parts, "lengths": buffers.write()}


def pick(shown, target):
    for part, shape in shown:
        if part["id"] == target["part"]:
            found = shape.Faces if target["kind"] == "face" else shape.Edges
            if target["index"] < len(found):
                return found[target["index"]]
    raise Refused("pick-gone")


def line_through(thing):
    """The direction something has, and for round things a point on its axis."""
    geometry = thing.Surface if isinstance(thing, Part.Face) else thing.Curve
    if isinstance(geometry, Part.Plane):
        return geometry.Axis, None, "flat"
    if isinstance(geometry, (Part.Line, Part.LineSegment)):
        return thing.tangentAt(thing.FirstParameter), None, "straight"
    if isinstance(geometry, (Part.Cylinder, Part.Circle)):
        return geometry.Axis, geometry.Center, "round"
    return None, None, None


def measure(job):
    shown = build_all(job["design"])
    if job.get("cut"):
        shown = cut_open(shown, job["cut"])
    first, second = (pick(shown, target) for target in job["targets"])
    distance, pairs, _ = first.distToShape(second)
    result = {"distance": distance, "from": numbers(pairs[0][0]), "to": numbers(pairs[0][1])}
    a, center_a, kind_a = line_through(first)
    b, center_b, kind_b = line_through(second)
    if a is not None and b is not None:
        angle = math.degrees(a.getAngle(b))
        angle = min(angle, 180 - angle)
        # A plane is described by what sticks out of it, so against a line it is the other way round.
        result["angle"] = 90 - angle if (kind_a == "flat") != (kind_b == "flat") else angle
        if center_a is not None and center_b is not None and angle < 1e-4:
            across = center_b - center_a
            result["axes"] = (across - a * across.dot(a)).Length
    return result


def clashes(job):
    shown = build_all(job["design"])
    found = []
    for index, (part, shape) in enumerate(shown):
        for other, body_ in shown[index + 1:]:
            if not shape.BoundBox.intersect(body_.BoundBox):
                continue
            volume = shape.common(body_).Volume
            if volume > 1e-3:
                found.append({"parts": [part["id"], other["id"]], "volume": volume})
    return {"clashes": found}


# Drawings: right, up and towards the viewer, for each view.
VIEWS = {
    "front": (V(1, 0, 0), V(0, 0, 1), V(0, -1, 0)),
    "back": (V(-1, 0, 0), V(0, 0, 1), V(0, 1, 0)),
    "top": (V(1, 0, 0), V(0, 1, 0), V(0, 0, 1)),
    "bottom": (V(1, 0, 0), V(0, -1, 0), V(0, 0, -1)),
    "right": (V(0, 1, 0), V(0, 0, 1), V(1, 0, 0)),
    "left": (V(0, -1, 0), V(0, 0, 1), V(-1, 0, 0)),
    "iso": (V(1, 1, 0).normalize(), V(-1, 1, 2).normalize(), V(1, -1, 1).normalize()),
}


def turned(shape, view):
    right, up, out = VIEWS[view]
    copy = shape.copy()
    copy.transformShape(App.Matrix(
        right.x, right.y, right.z, 0, up.x, up.y, up.z, 0, out.x, out.y, out.z, 0, 0, 0, 0, 1,
    ), True)
    return copy


def flat(point):
    return [round(point.x, 4), round(point.y, 4)]


def drawing(job):
    import TechDraw

    shown = build_all(job["design"])
    size = whole_box(shown).DiagonalLength
    fine = max(0.01, size * 0.0005)

    def view(shapes, name):
        seen = turned(Part.makeCompound(shapes), name)
        groups = TechDraw.projectEx(seen, V(0, 0, 1))
        lines = {"visible": [], "hidden": []}
        # Sharp edges, smooth ones, seams, outlines and helper lines, first seen and then hidden.
        for index, key in ((0, "visible"), (3, "visible"), (5, "hidden"), (8, "hidden")):
            for edge in groups[index].Edges if not groups[index].isNull() else []:
                if edge.Length > 1e-3:
                    lines[key].append([flat(point) for point in points_of(edge, fine)])
        circles = []
        for edge in seen.Edges:
            curve = edge.Curve
            if isinstance(curve, Part.Circle) and edge.isClosed() and abs(abs(curve.Axis.z) - 1) < 1e-6:
                circles.append({"at": flat(curve.Center), "radius": curve.Radius})
        box = box_of(seen)
        return {"name": name, **lines, "circles": circles, "min": [box.XMin, box.YMin], "max": [box.XMax, box.YMax]}

    views = [view([shape for _, shape in shown], name) for name in job["views"]]
    cut = job.get("cut")
    if cut:
        opened = cut_open(shown, cut)
        # Seen from the side that was taken away.
        name = {"x": ("right", "left"), "y": ("back", "front"), "z": ("top", "bottom")}[cut["axis"]][1 if cut.get("flip") else 0]
        section = view([shape for _, shape in opened], name)
        section["name"] = "section"
        section["hidden"] = []
        section["hatched"] = []
        for part, shape in opened:
            for face in shape.Faces:
                if is_cut_face(face, cut):
                    ring = turned(face, name)
                    loops = []
                    for wire in ring.Wires:
                        loop = []
                        for edge in wire.OrderedEdges:
                            points = points_of(edge, fine)
                            if edge.Orientation == "Reversed":
                                points.reverse()
                            loop.extend(flat(point) for point in points)
                        loops.append(loop)
                    section["hatched"].append({"part": part["id"], "loops": loops})
        views.append(section)
    return {"views": views}


def step_file(job):
    import Import

    document = App.newDocument("JAY")
    objects = []
    for index, (part, shape) in enumerate(build_all(job["design"])):
        thing = document.addObject("Part::Feature", "Part" + str(index + 1))
        thing.Label = part["name"]
        thing.Shape = shape
        objects.append(thing)
    document.recompute()
    Import.export(objects, os.path.join(os.getcwd(), "result.step"))
    return {}


def read_step(job):
    import Import

    document = App.newDocument("JAY")
    Import.insert(os.path.join(os.getcwd(), "input.step"), document.Name)
    found = []

    def walk(thing, placement, label):
        linked = thing.getLinkedObject(True) if hasattr(thing, "getLinkedObject") else thing
        here = placement.multiply(thing.Placement) if hasattr(thing, "Placement") else placement
        inside = getattr(linked, "Group", None)
        if inside is not None:
            for child in inside:
                walk(child, here, child.Label)
            return
        shape = getattr(linked, "Shape", None)
        if shape is None or shape.isNull():
            return
        shape = shape.copy()
        shape.Placement = App.Placement()
        found.append((label, shape, here))

    children = {child.Name for thing in document.Objects for child in thing.OutList}
    for thing in document.Objects:
        if thing.Name not in children:
            walk(thing, App.Placement(), thing.Label)

    parts = []
    skipped = 0
    for label, shape, place in found:
        if not shape.Solids:
            closed = [shell for shell in shape.Shells if shell.isClosed()]
            if not closed:
                skipped += 1
                continue
            shape = Part.makeCompound([Part.makeSolid(shell) for shell in closed])
        elif len(shape.Solids) == 1:
            shape = shape.Solids[0]
        if len(parts) >= 500:
            raise Refused("too-many-parts")
        name = "body-" + str(len(parts)) + ".brep"
        shape.exportBrep(name)
        z, y, x = place.Rotation.toEuler()
        parts.append({"name": label, "file": name, "position": numbers(place.Base), "rotation": [x, y, z]})
    if not parts:
        raise Refused("no-solids")
    return {"parts": parts, "skipped": skipped}


def build(job):
    shown = build_all(job["design"])
    cut = job.get("cut")
    if cut:
        shown = cut_open(shown, cut)
    return draw(shown, cut)


def check(job):
    """Uses each part of FreeCAD that JAY needs once, so a broken installation shows right away."""
    import Import  # noqa: F401
    import MeshPart  # noqa: F401
    import TechDraw  # noqa: F401

    if abs(Part.makeBox(10, 10, 10).Volume - 1000) > TINY:
        raise Refused("failed")
    return {"version": ".".join(App.Version()[:3])}


TASKS = {
    "check": check,
    "build": build,
    "measure": measure,
    "clashes": clashes,
    "drawing": drawing,
    "step": step_file,
    "read": read_step,
}


def main():
    with open("job.json", encoding="utf-8") as file:
        job = json.load(file)
    guard.close(job["seconds"])
    try:
        result = {"ok": True, **TASKS[job["task"]](job)}
    except Refused as refusal:
        result = {"ok": False, "code": refusal.code, **refusal.where}
    except MemoryError:
        result = {"ok": False, "code": "too-detailed"}
    except Exception as error:
        result = {"ok": False, "code": "failed", "detail": type(error).__name__ + ": " + str(error)[:300]}
    with open("result.json", "w", encoding="utf-8") as file:
        json.dump(result, file, allow_nan=False)
    sys.stdout.flush()
    # Without this FreeCAD would wait for more input.
    os._exit(0)


main()
