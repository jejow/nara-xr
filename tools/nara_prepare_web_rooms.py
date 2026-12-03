"""Author the detailed IF 110 and Oxford Seminar Blender models for NARA WebXR."""

import argparse
import math
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

import bpy
from mathutils import Vector
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from nara_prepare_classroom import aim, light, preview_slide
from nara_prepare_if101 import (
    ENVIRONMENT, HALF_DEPTH, HALF_WIDTH, ROOT, TILE_SIZE, box, collection, image_surface,
    rounded_box, surface, tint, wooden_part, write_png,
)


ASSETS = ROOT / "assets/blender"
SLIDE = ROOT / "webxr/public/media/slides/slide_1.jpg"
WIDTH, DEPTH, HEIGHT = 5.05, 4.45, 3.85


def marker(name, point, angle=0):
    item = bpy.data.objects.new(name, None)
    item.empty_display_type = "ARROWS"
    item.empty_display_size = .15
    item.location = point
    item.rotation_euler.z = angle
    bpy.context.scene.collection.objects.link(item)
    return item


def camera(name, point, target, lens):
    data = bpy.data.cameras.new(name)
    data.lens = lens
    item = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(item)
    item.location = point
    aim(item, target)
    return item


def save_room(filename):
    bpy.ops.object.select_all(action="DESELECT")
    # All used textures are already packed. Keep their names when saving to a different folder.
    bpy.data.use_autopack = False
    for image in bpy.data.images:
        if image.packed_files:
            name = image.filepath.replace("\\", "/").rsplit("/", 1)[-1] or image.name
            image.filepath = "//" + name
            for packed in image.packed_files:
                packed.filepath = image.filepath
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(ASSETS / filename), compress=True, relative_remap=False)


def audit_sightlines():
    bpy.context.view_layer.update()
    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    screen = scene.objects["NaraScreen"].location
    half_width = (scene.objects["NaraScreenEdge"].location - screen).length
    seats = [o for o in scene.objects if o.name.startswith("NaraAudienceSeat_")]
    if len(seats) != 24:
        raise RuntimeError("Expected 24 audience seats.")
    for seat in seats:
        eye = seat.location + Vector((0, 0, 1.15))
        for x, z in ((0, 0), (-.90, -.48), (.90, -.48), (-.90, .48), (.90, .48)):
            ray = screen + half_width * Vector((x, 0, z)) - eye
            hit, _, _, _, item, _ = scene.ray_cast(depsgraph, eye, ray.normalized(), distance=ray.length - .025)
            if hit:
                raise RuntimeError(f"{item.name} obstructs the screen from {seat.name}.")
    print(f"Checked {len(seats) * 5} paths from the audience to the projection screen.", flush=True)


def contact_floor(name, x_limit, y_limit, chairs, hardwood=False):
    """Put soft furniture contact and filtered daylight in the floor's color map."""
    texture_size = 1024
    unit = (np.arange(texture_size, dtype=np.float32) + .5) / texture_size
    u, v = np.meshgrid(unit, unit[::-1])
    x, y = (u * 2 - 1) * x_limit, (v * 2 - 1) * y_limit
    left, right = x + x_limit, x_limit - x
    along = y + y_limit
    random = np.random.default_rng(301 if hardwood else 110)
    noise = random.normal(0, .85, u.shape)
    if hardwood:
        courses = left / .19
        course = np.floor(courses).astype(int)
        lengths = along / 1.45 + (course * .381966) % 1
        joints = np.minimum(lengths % 1, 1 - lengths % 1)
        fine_grain = np.sin(160 * left + .9 * np.sin(along * 6))
        low_grain = np.sin(53 * left + 1.8 * np.sin(along * 3.1))
        board_variation = 6.6 * np.sin(course * 7.197 + np.floor(lengths) * 2.4)
        shade = noise + fine_grain * 1.5 + low_grain * 3.0 + board_variation
        seam = np.minimum(courses % 1, 1 - courses % 1)
        joints = np.minimum(seam * .19, joints * 1.45)
        grain = np.array([171, 132, 92], dtype=np.float32) + shade[..., None]
        base = grain - np.exp(-joints**2 / .000017)[..., None] * 19
        daylight = .90 + .12 * np.exp(-left / 3.2)
        reach = np.clip((left - .76) / .21, 0, 1) * np.clip((4.18 - left) / .46, 0, 1)
        for center in (-2.76, -.01, 2.74):
            through_sash = y + .17 * left - center
            soft_edge = np.clip((.91 - np.abs(through_sash)) / .19, 0, 1)
            bars = np.exp(-((through_sash + .225) % .45 - .225)**2 / .004)
            daylight += .13 * reach * soft_edge * (1 - .34 * bars)
    else:
        across, length = left / TILE_SIZE, along / TILE_SIZE
        joint = np.minimum.reduce([across % 1, 1 - across % 1, length % 1, 1 - length % 1])
        tile_variation = 3.4 * np.sin(np.floor(across) * 4.18 + np.floor(length) * 7.91)
        stain = np.sin(x * 4.5 + y * .48) * np.sin(y * 3.47) * 1.1
        glaze = np.array([207, 198, 171], dtype=np.float32) + (noise + tile_variation + stain)[..., None]
        edge = 1 - np.exp(-(joint / .022)**2)
        base = glaze * edge[..., None] + np.array([124, 118, 104]) * (1 - edge[..., None])
        daylight = .90 + .14 * np.exp(-right / 3.05)

    nearest_wall = np.minimum.reduce([left, right, along, y_limit - y])
    contact = .105 * np.exp(-nearest_wall / .125)
    for cx, cy, angle in chairs:
        dx, dy = x - cx, y - cy
        cosine, sine = math.cos(angle), math.sin(angle)
        local_x, local_y = cosine * dx + sine * dy, -sine * dx + cosine * dy
        contact += .075 * np.exp(-((local_x / .32)**2 + (local_y / .39)**2) / 2)
        for fx in (-.224, .224):
            for fy in (-.218, .218):
                contact += .24 * np.exp(-((local_x - fx)**2 + (local_y - fy)**2) / .0041)
        for fx in (-.11, .11):
            contact += .13 * np.exp(-((local_x - fx) / .11)**2 - ((local_y - .40) / .19)**2)
    pixels = base * (daylight * (1 - np.minimum(contact, .38)))[..., None]
    mat = tint(name, "C0AA89", .43 if hardwood else .33)
    with TemporaryDirectory(prefix="nara-floor-") as folder:
        path = Path(folder) / (name + ".png")
        write_png(path, pixels)
        image_surface(mat, path)
    return mat


def floor_quad(name, x_limit, y_limit, material):
    return surface(name, [(-x_limit, -y_limit, 0), (x_limit, -y_limit, 0),
                          (x_limit, y_limit, 0), (-x_limit, y_limit, 0)],
                   [(0, 1, 2, 3)], material, [(0, 0), (1, 0), (1, 1), (0, 1)])


def if110():
    bpy.ops.wm.open_mainfile(filepath=str(ASSETS / "NARA-IF-101.blend"))
    scene = bpy.context.scene
    scene["reference"] = "Adaptasi untuk latihan IF 110 berdasarkan foto IF 101 tim dan fasilitas Teknik Informatika ITS."
    seats = sorted((o for o in scene.objects if o.name.startswith("NaraAudienceSeat_")), key=lambda o: o.name)
    floor = bpy.data.objects["IF101 ceramic floor"]
    floor.data.materials[0] = contact_floor("IF110 beige ceramic and contact shadows", HALF_WIDTH, HALF_DEPTH,
                                          [(o.location.x, o.location.y, 0) for o in seats])
    for index, uv in enumerate(((0, 0), (1, 0), (1, 1), (0, 1))):
        floor.data.uv_layers.active.data[index].uv = uv
    collection("06 Detail WebXR IF 110")
    wood = bpy.data.materials["IF101 varnished wood"]
    for i, seat in enumerate(seats, 1):
        x, y = seat.location.x, seat.location.y
        wooden_part(f"Chair {i:02} armrest", (x + .263, y + .047, .665), (.112, .435, .028), wood, .007, -.02)
        for side, offset in (("front", .193), ("rear", -.162)):
            wooden_part(f"Chair {i:02} {side} armrest post", (x + .249, y + offset, .548),
                        (.038, .044, .215), wood)
    baseboard = tint("IF110 beige tile baseboard", "BCB19A", .62)
    for y in (-HALF_DEPTH + .012, HALF_DEPTH - .012):
        box("Ceramic wall baseboard", (0, y, .049), (2 * HALF_WIDTH, .023, .098), baseboard)
    for x, start, end in ((HALF_WIDTH - .012, -3.48, 3.48), (-HALF_WIDTH + .012, -3.48, .33),
                          (-HALF_WIDTH + .012, 2.95, 3.48)):
        box("Side wall ceramic baseboard", (x, (start + end) / 2, .049), (.023, end - start, .098), baseboard)
    bpy.data.objects["IF101 dari belakang"].name = "Sudut ruangan"
    audit_sightlines()
    save_room("NARA-IF-110.blend")


def oxford_seats():
    for row, radius, angles in (("A", 2.96, (16, 29.5, 43, 56.5, 70)),
                                ("B", 4.32, (14, 24.5, 35, 45.5, 56, 66.5, 77))):
        symmetric = [-angle for angle in reversed(angles)] + list(angles)
        for index, degrees in enumerate(symmetric, 1):
            angle = math.radians(degrees)
            yield f"{row}{index:02}", radius * math.sin(angle), 1.28 - radius * math.cos(angle), angle


def finish_materials():
    materials = {
        "plaster": tint("Warm lime plaster", "E4DACE", .84),
        "stone": tint("Buff limestone reveals", "CABEAB", .76),
        "ceiling": tint("Whitewashed acoustic ceiling", "E3DED2", .85),
        "oak": tint("Smoked oak joinery", "725334", .49),
        "trim": tint("Oak shadow gaps", "4A3928", .60),
        "sash": tint("Painted window sash", "E6DFD3", .54),
        "glass": tint("Thin window glazing", "C9E2EE", .20),
        "fabric": tint("Deep green wool upholstery", "30534C", .88),
        "seam": tint("Upholstery seam", "22433D", .89),
        "metal": tint("Graphite equipment", "34373A", .56),
        "brass": tint("Brushed brass", "A98752", .31),
        "lamp": tint("Warm opal lamp", "FFF1D4", .47),
        "slate": tint("Slate AV panel", "424746", .82),
        "screen": tint("Projection fabric", "ECE9E2", .80),
        "garden": tint("Courtyard grass", "536138", .94),
        "foliage": tint("Courtyard hedge", "627547", .95),
    }
    image_surface(materials["oak"], ENVIRONMENT / "IF101Wood.png")
    materials["glass"].node_tree.nodes.get("Principled BSDF").inputs["Alpha"].default_value = .13
    emitter = materials["lamp"].node_tree.nodes.get("Principled BSDF")
    emitter.inputs["Emission Color"].default_value = materials["lamp"].diffuse_color
    emitter.inputs["Emission Strength"].default_value = .38
    materials["brass"].node_tree.nodes.get("Principled BSDF").inputs["Metallic"].default_value = .67
    return materials


def windows_and_daylight(m):
    collection("Jendela batu dan halaman")
    x = -WIDTH
    centers = (-2.76, -.01, 2.74)
    sill, top, half = .77, 3.24, .91
    spans = [-DEPTH] + [c + sign * half for c in centers for sign in (-1, 1)] + [DEPTH]
    for lo, hi in zip(spans[::2], spans[1::2]):
        box("Window wall pier", (x-.10, (lo+hi)/2, HEIGHT/2), (.20, hi-lo, HEIGHT), m["plaster"])
    for bottom, upper in ((0, sill), (top, HEIGHT)):
        box("Left window wall spandrel", (x-.10, 0, (bottom+upper)/2), (.20, 2*DEPTH, upper-bottom), m["plaster"])
    for center in centers:
        box("Deep limestone sill", (x + .115, center, sill), (.37, 2*half+.17, .104), m["stone"])
        box("Limestone head", (x + .040, center, top), (.26, 2*half+.15, .106), m["stone"])
        box("Single glazing sheet", (x-.090, center, (sill+top)/2), (.012, 2*half, top-sill), m["glass"])
        for offset in (-half, -half*.50, 0, half*.50, half):
            depth = .158 if abs(offset) == half else .068
            box("Sash upright", (x+.016, center+offset, (sill+top)/2), (depth, .045, top-sill), m["sash"])
        for z in (sill+.040, 1.36, 1.94, 2.51, top-.041):
            box("Hand-painted glazing bar", (x+.034, center, z), (.091, 2*half, .045), m["sash"])
        box("Low radiator beneath sill", (x+.104, center, .372), (.17, 1.61, .50), m["sash"])
        for fin in range(17):
            box("Radiator fin", (x+.205, center+(fin-8)*.086, .377), (.025, .044, .425), m["stone"])
        light("Soft garden daylight", (x+.12, center, 2.43), (-1., center+.46, .78),
              265, 1.60, (.84, .91, 1.), 2.34)

    box("Grass outside the seminar room", (-8.9, 0, -.12), (8.0, 18.0, .22), m["garden"])
    box("Garden gravel path", (-7.43, 0, .004), (1.3, 17.8, .014), m["stone"])
    box("Collegiate stone wall across the garden", (-11.6, 0, 1.35), (.24, 16.2, 2.7), m["stone"])
    box("Coping above the garden wall", (-11.55, 0, 2.742), (.37, 16.27, .084), m["sash"])
    box("Lower course of the garden wall", (-11.45, 0, .255), (.092, 16.20, .14), m["stone"])
    for y in range(-7, 8, 2):
        box("Stone garden wall pier", (-11.43, y, 1.43), (.43, .38, 2.86), m["stone"])
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1, location=(-9.64, y, .78))
        hedge = bpy.context.object
        hedge.name = "Trimmed garden hedge"
        hedge.scale = (.60, 1.16, .85 + .065 * math.cos(y))
        hedge.data.materials.append(m["foliage"])
        for face in hedge.data.polygons:
            face.use_smooth = True


def seminar_walls(seats, m):
    collection("Plafon, dinding dan panel kayu")
    floor_quad("Staggered oak boards", WIDTH, DEPTH, contact_floor(
        "Oxford oak floor and contact shadows", WIDTH, DEPTH, [(x, y, angle) for _, x, y, angle in seats], hardwood=True))
    box("Right lime plaster wall", (WIDTH+.10, 0, HEIGHT/2), (.20, 2*DEPTH, HEIGHT), m["plaster"])
    for side in (-1, 1):
        box("Lime plaster end wall", (0, side*(DEPTH+.10), HEIGHT/2), (2*WIDTH+.4, .20, HEIGHT), m["plaster"])
        box("Oak end wall skirting", (0, side*(DEPTH-.026), .076), (2*WIDTH, .053, .152), m["trim"])
        box("Side oak skirting", (side*(WIDTH-.026), 0, .076), (.053, 2*DEPTH, .152), m["trim"])
    box("Acoustic ceiling", (0, 0, HEIGHT+.08), (2*WIDTH+.4, 2*DEPTH+.4, .16), m["ceiling"])
    for y in (-3.16, -1.58, 0, 1.58, 3.16):
        box("Shallow cross beam", (0, y, HEIGHT-.069), (2*WIDTH, .205, .137), m["stone"])
    for y in (-2.35, 0, 2.35):
        for x in (-2.28, 2.28):
            box("Acoustic lighting recess", (x, y, 3.70), (1.26, .165, .037), m["trim"])
            box("Warm recessed diffuser", (x, y, 3.674), (1.15, .102, .016), m["lamp"])
            light("Warm interior wash", (x, y, 3.64), (x, y, .30), 31, .98, (1, .91, .78), .15)
    for i in range(8):
        y = -3.85 + i * 1.10
        box("Oak wainscot inset", (WIDTH-.037, y, .585), (.075, 1.053, .886), m["trim"])
        for z in (.165, 1.018):
            box("Oak wainscot horizontal rail", (WIDTH-.075, y, z), (.096, 1.09, .072), m["sash"])
        for side in (-1, 1):
            box("Oak wainscot stile", (WIDTH-.072, y+side*.51, .588), (.089, .06, .845), m["sash"])


def bookcases_and_entry(m):
    collection("Rak buku dan pintu")
    rng = np.random.default_rng(8)
    side = -DEPTH + .17
    spines = [tint("Book cloth " + label, color, .83) for label, color in
              (("navy", "25354C"), ("burgundy", "6C3F38"), ("green", "48583C"), ("paper", "BAA988"))]
    for center in (-3.42, 3.42):
        box("Bookcase shadowed back", (center, side-.116, 1.28), (2.12, .065, 2.45), m["trim"])
        for x in (center-1.03, center, center+1.03):
            wooden_part("Vertical oak bookcase stile", (x, side, 1.28), (.069, .34, 2.46), m["oak"])
        for z in (.203, .75, 1.29, 1.83, 2.50):
            wooden_part("Open oak shelf", (center, side+.017, z), (2.11, .36, .057), m["oak"])
        for shelf in (.75, 1.29, 1.83):
            for start in (center-.99, center+.060):
                advance = .033
                for index in range(8):
                    width = float(rng.uniform(.046, .086))
                    height = float(rng.uniform(.235, .430))
                    b = box("Clothbound book spine", (start+advance+width/2, side+.076, shelf+.031+height/2),
                            (width, .196, height), spines[int(rng.integers(len(spines)))])
                    b.rotation_euler.y = float(rng.uniform(-.055, .055))
                    advance += width + float(rng.uniform(.005, .022))
    for x in (-.655, .655):
        wooden_part("Door architrave upright", (x, -DEPTH+.094, 1.18), (.15, .16, 2.36), m["oak"])
    wooden_part("Door architrave lintel", (0, -DEPTH+.094, 2.37), (1.47, .16, .17), m["oak"])
    wooden_part("Oak seminar entry", (0, -DEPTH+.064, 1.153), (1.218, .116, 2.287), m["oak"])
    for z in (.47, 1.41):
        box("Recessed oak door panel", (0, -DEPTH+.132, z), (.92, .019, .63), m["trim"])
    rounded_box("Brass door lever", (.427, -DEPTH+.179, 1.075), (.196, .089, .023), m["brass"], .008)


def arc_chairs(seats, m):
    collection("Kursi seminar dalam dua lengkung")
    legs = []
    for x in (-.219, .219):
        for y in (-.218, .218):
            part = wooden_part("Splayed oak chair leg", (x, y, .228), (.044, .044, .456), m["oak"], .006)
            part.rotation_euler.y = math.copysign(-.081, x)
            part.rotation_euler.x = math.copysign(.050, y)
            legs.append(part)
        support = wooden_part("Oak backrest upright", (x, -.243, .633), (.044, .048, .473), m["oak"], .006)
        support.rotation_euler.x = .123
        legs.append(support)
    apron = wooden_part("Curved oak chair apron", (0, -.001, .405), (.506, .511, .072), m["oak"], .019)
    seat = rounded_box("Tailored wool seat", (0, .001, .455), (.520, .508, .067), m["fabric"], .024, 3)
    welt = rounded_box("Piped seat edge", (0, .001, .436), (.521, .509, .014), m["seam"], .005, 2)
    back = rounded_box("Curved wool seat back", (0, -.259, .756), (.484, .079, .350), m["fabric"], .032, 3)
    back.rotation_euler.x = .123
    for obj in (seat, welt, back):
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=obj.modifiers[0].name)
    template = [*legs, apron, seat, welt, back]
    bpy.ops.object.select_all(action="DESELECT")
    for obj in template:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = apron
    bpy.ops.object.join()
    bpy.context.scene.cursor.location = (0, 0, 0)
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
    chair = bpy.context.object
    for label, x, y, angle in seats:
        instance = chair.copy()
        bpy.context.collection.objects.link(instance)
        instance.name = "Upholstered Oxford seminar seat " + label
        instance.location = (x, y, 0)
        instance.rotation_euler.z = angle
        marker("NaraAudienceSeat_" + label, (x, y, .007), angle)
    bpy.data.objects.remove(chair, do_unlink=True)


def presentation_area(m):
    collection("Layar dan area presentasi")
    screen = (0, DEPTH-.122, 2.145)
    size = 3.68
    screen_height = size * 9 / 16
    box("Recessed projection surround", (0, DEPTH-.061, screen[2]), (size+.24, .11, screen_height+.25), m["slate"])
    box("Projection backing", (0, screen[1]+.015, screen[2]), (size, .02, screen_height), m["screen"])
    box("Motorized screen housing", (0, screen[1]+.002, screen[2]+screen_height/2+.079), (size+.16, .161, .096), m["oak"])
    box("Weighted screen hem", (0, screen[1]+.009, screen[2]-screen_height/2-.020), (size+.045, .071, .030), m["metal"])
    for x in (-2.33, 2.33):
        box("Presentation audio grille", (x, DEPTH-.075, 2.62), (.154, .144, .543), m["metal"])
        for z in (2.45, 2.57, 2.69, 2.81):
            box("Speaker grille slot", (x, DEPTH-.148, z), (.11, .012, .029), m["slate"])
    for x in (-3.38, 3.38):
        for z in (1.27, 3.29):
            box("Framed wall panel rail", (x, DEPTH-.063, z), (1.34, .072, .058), m["sash"])
        for offset in (-.646, .646):
            box("Framed wall panel stile", (x+offset, DEPTH-.063, 2.28), (.058, .072, 2.03), m["sash"])
    lectern = (-2.16, 2.71)
    x, y = lectern
    rounded_box("Low-profile dark lectern foot", (x, y, .048), (.526, .45, .092), m["metal"], .019)
    wooden_part("Tapered oak lectern upright", (x, y, .534), (.365, .234, .941), m["oak"], .020)
    top = wooden_part("Lectern reading surface", (x, y, 1.010), (.612, .425, .059), m["oak"], .013)
    top.rotation_euler.x = .120
    rounded_box("Lectern paper ledge", (x, y-.191, 1.015), (.543, .024, .024), m["metal"], .004)
    rounded_box("Reading light housing", (x+.194, y+.128, 1.071), (.135, .043, .022), m["brass"], .007)
    marker("NaraLectern", (x, y, 0))
    marker("NaraPresenter", (.04, 2.66, 1.64))
    marker("NaraSightline", (0, -1.02, 1.30))
    marker("NaraScreen", screen)
    marker("NaraScreenEdge", (screen[0]+size/2, screen[1], screen[2]))
    preview_slide(SLIDE, "Slide Oxford example", screen, (1, 0, 0), (0, 0, 1), size, screen_height)


def oxford():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene["reference"] = "Ruang seminar orisinal, terinspirasi tata letak setengah lingkaran University College Oxford dan seminar Faculty of Law."
    seats = list(oxford_seats())
    materials = finish_materials()
    seminar_walls(seats, materials)
    windows_and_daylight(materials)
    bookcases_and_entry(materials)
    arc_chairs(seats, materials)
    presentation_area(materials)
    collection("Kamera pratinjau")
    scene.camera = camera("Sudut ruangan", (3.78, -4.05, 2.18), (-.6, 1.06, 1.52), 19)
    camera("Sudut pembicara", (.04, 2.66, 1.64), (0, -1.02, 1.30), 19)
    camera("Lingkar kursi", (.85, 3.57, 3.28), (0, -.3, .76), 20)
    scene.world = bpy.data.worlds.new("Oxford garden daylight")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = (.58, .68, .79, 1)
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = .29
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 16
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1280, 800
    scene.render.resolution_percentage = 100
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                area.spaces.active.region_3d.view_perspective = "CAMERA"
                area.spaces.active.shading.color_type = "MATERIAL"
    audit_sightlines()
    save_room("NARA-Oxford-Seminar.blend")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("room", nargs="?", choices=("if110", "oxford", "all"), default="all")
    choice = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []).room
    if choice in ("if110", "all"):
        if110()
    if choice in ("oxford", "all"):
        oxford()
