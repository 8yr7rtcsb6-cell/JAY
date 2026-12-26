"""JAY's Blender worker, for models made of triangles. Blender runs it once per job, without a
window, in an empty folder.

It reads `job.json`, which JAY has checked, and `mesh-0.stl` and so on. It writes `result.json`
and `result.stl`. A job is only data: the step is looked up in a table here, and no text from a
job is ever run. Lengths are millimetres.
"""

import array
import json
import math
import os
import struct
import sys

sys.path.insert(0, os.getcwd())
import guard  # noqa: E402

import bpy  # noqa: E402
import bmesh  # noqa: E402

# A triangle in a binary STL: its direction, three corners, and two spare bytes. No numpy here,
# because some Linux packages of Blender come without it.
RECORD = struct.Struct("<12fH")
MOST_TRIANGLES = 2000000


class Refused(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def read(name):
    """A binary STL as an object, with corners at one place joined into one."""
    with open(name, "rb") as file:
        file.seek(80)
        count = struct.unpack("<I", file.read(4))[0]
        corners = array.array("f")
        for record in RECORD.iter_unpack(file.read(count * RECORD.size)):
            corners.extend(record[3:12])
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(count * 3)
    mesh.vertices.foreach_set("co", corners)
    mesh.loops.add(count * 3)
    mesh.loops.foreach_set("vertex_index", array.array("i", range(count * 3)))
    mesh.polygons.add(count)
    mesh.polygons.foreach_set("loop_start", array.array("i", range(0, count * 3, 3)))
    mesh.update(calc_edges=True)
    size = max(max(corners[axis::3]) - min(corners[axis::3]) for axis in range(3)) if count else 0

    def join(body):
        bmesh.ops.remove_doubles(body, verts=body.verts, dist=max(1e-5, size * 1e-6))
        bmesh.ops.dissolve_degenerate(body, edges=body.edges, dist=max(1e-6, size * 1e-7))

    edit(mesh, join)
    thing = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(thing)
    return thing


def edit(mesh, change):
    body = bmesh.new()
    body.from_mesh(mesh)
    change(body)
    body.to_mesh(mesh)
    body.free()
    mesh.update()


def write(mesh, name):
    mesh.calc_loop_triangles()
    count = len(mesh.loop_triangles)
    if count == 0:
        raise Refused("nothing-left")
    if count > MOST_TRIANGLES:
        raise Refused("too-detailed")
    points = [vertex.co for vertex in mesh.vertices]
    if not all(math.isfinite(value) for point in points for value in point):
        raise Refused("failed")
    with open(name, "wb") as file:
        file.write(b"JAY".ljust(80, b" ") + struct.pack("<I", count))
        for triangle in mesh.loop_triangles:
            a, b, c = (points[corner] for corner in triangle.vertices)
            file.write(RECORD.pack(*(b - a).cross(c - a).normalized(), *a, *b, *c, 0))


def facts(mesh):
    body = bmesh.new()
    body.from_mesh(mesh)
    open_edges = sum(1 for edge in body.edges if not edge.is_manifold)
    bmesh.ops.triangulate(body, faces=body.faces)
    found = {
        "triangles": len(body.faces),
        "volume": abs(body.calc_volume(signed=True)),
        "area": sum(face.calc_area() for face in body.faces),
        "openEdges": open_edges,
    }
    body.free()
    return found


def modified(thing, kind, **settings):
    """The object's mesh after one of Blender's modifiers."""
    modifier = thing.modifiers.new("step", kind)
    for name, value in settings.items():
        setattr(modifier, name, value)
    seen = thing.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = bpy.data.meshes.new_from_object(seen)
    thing.modifiers.clear()
    thing.data = mesh
    return thing


def boolean(things, job):
    first, *tools = things
    if not tools:
        raise Refused("needs-two")
    operation = {"join": "UNION", "cut": "DIFFERENCE", "overlap": "INTERSECT"}[job["mode"]]
    for tool in tools:
        modified(first, "BOOLEAN", operation=operation, solver="EXACT", object=tool)
    return first


def rounded(things, job):
    return modified(
        things[0], "BEVEL", width=job["width"], segments=job["segments"], limit_method="ANGLE",
        angle_limit=math.radians(job["angle"]), offset_type="OFFSET", use_clamp_overlap=True,
    )


def sliced(things, job):
    axis = "xyz".index(job["axis"])
    normal = [0, 0, 0]
    normal[axis] = 1
    spot = [value * job["at"] for value in normal]

    def change(body):
        everything = body.verts[:] + body.edges[:] + body.faces[:]
        cut = bmesh.ops.bisect_plane(
            body, geom=everything, plane_co=spot, plane_no=normal, dist=1e-6,
            clear_outer=job["keep"] == "below", clear_inner=job["keep"] == "above",
        )
        rim = [entry for entry in cut["geom_cut"] if isinstance(entry, bmesh.types.BMEdge) and entry.is_boundary]
        if rim:
            # Fills rings inside rings the right way, so a cut tube stays a tube.
            bmesh.ops.triangle_fill(body, edges=rim, use_beauty=True)
            bmesh.ops.recalc_face_normals(body, faces=body.faces)

    edit(things[0].data, change)
    return things[0]


def hollow(things, job):
    return modified(things[0], "SOLIDIFY", thickness=job["thickness"], offset=-1, use_even_offset=True)


def simplified(things, job):
    return modified(things[0], "DECIMATE", decimate_type="COLLAPSE", ratio=job["ratio"])


def smoothed(things, job):
    return modified(things[0], "SUBSURF", levels=job["levels"], render_levels=job["levels"])


def repaired(things, job):
    def change(body):
        loose = [vertex for vertex in body.verts if not vertex.link_faces]
        bmesh.ops.delete(body, geom=loose, context="VERTS")
        bmesh.ops.holes_fill(body, edges=[edge for edge in body.edges if edge.is_boundary], sides=0)
        bmesh.ops.triangulate(body, faces=[face for face in body.faces if len(face.verts) > 3])
        bmesh.ops.recalc_face_normals(body, faces=body.faces)
        if body.calc_volume(signed=True) < 0:
            bmesh.ops.reverse_faces(body, faces=body.faces)

    edit(things[0].data, change)
    return things[0]


STEPS = {
    "boolean": boolean,
    "round": rounded,
    "slice": sliced,
    "hollow": hollow,
    "simplify": simplified,
    "smooth": smoothed,
    "repair": repaired,
}


def finish(answer):
    with open("result.json", "w", encoding="utf-8") as file:
        json.dump(answer, file, allow_nan=False)
    sys.stdout.flush()
    os._exit(0)


def main():
    with open("job.json", encoding="utf-8") as file:
        job = json.load(file)
    guard.close(job["seconds"])
    try:
        if job["do"] == "check":
            finish({"ok": True, "version": bpy.app.version_string})
        for thing in list(bpy.data.objects):
            bpy.data.objects.remove(thing)
        things = [read("mesh-" + str(index) + ".stl") for index in range(job["meshes"])]
        before = [facts(thing.data) for thing in things]
        result = STEPS[job["do"]](things, job)
        write(result.data, "result.stl")
        answer = {"ok": True, "before": before, "after": facts(result.data)}
    except Refused as refusal:
        answer = {"ok": False, "code": refusal.code}
    except MemoryError:
        answer = {"ok": False, "code": "too-detailed"}
    except Exception as error:
        answer = {"ok": False, "code": "failed", "detail": type(error).__name__ + ": " + str(error)[:300]}
    finish(answer)


main()
