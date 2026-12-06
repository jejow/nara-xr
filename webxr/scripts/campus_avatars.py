"""Prepare WebXR student textures and resolve the pinned Rocketbox source rigs."""

from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
from pathlib import Path
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / ".local/campus-avatars"
BUILT_IN = ROOT / "NARA/Assets/FinalProject/Characters/Rocketbox"
MANIFEST = json.loads(Path(__file__).with_name("campus-cast.json").read_text("utf-8"))

# Each texture atlas packs the torso in the center and two arm and leg islands at the sides.
# These are the end rows of the sleeve islands, before the bare hands or forearms.
MEN_SLEEVES = {
    "Business_Male_06": .837, "Male_Adult_02": .843, "Male_Adult_04": .837,
    "Male_Adult_06": .720, "Male_Adult_08": .730, "Male_Adult_09": .560,
    "Male_Adult_10": .831, "Male_Adult_11": .578, "Male_Adult_12": .829,
    "Male_Adult_16": .575, "Male_Adult_17": .834, "Male_Adult_18": .834, "Male_Adult_20": .696,
}
WOMEN_SHORT_SLEEVES = {"Female_Adult_01", "Female_Adult_08", "Female_Adult_13", "Female_Adult_17"}


def source_name(profile_id):
    return MANIFEST["cast"][profile_id].get("base", profile_id)


def rig_folder(profile_id):
    source = source_name(profile_id)
    root = WORK / "sources" if source in MANIFEST["sources"] else BUILT_IN
    return root / source


def texture_folder(profile_id):
    return WORK / "textures" / profile_id


def fetch_source(job):
    from PIL import Image

    source, path, expected = job
    is_rig = path.endswith(".fbx")
    target = WORK / "sources" / source / ("Actor.fbx" if is_rig else Path(path).stem + ".png")
    if target.is_file():
        return
    url = f"https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/{MANIFEST['revision']}/{path}"
    with urlopen(url, timeout=90) as response:
        data = response.read()
    blob = hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest()
    if blob != expected:
        raise RuntimeError(f"Rocketbox source hash mismatch: {path}")
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(target.suffix + ".part")
    if is_rig:
        temporary.write_bytes(data)
    else:
        with Image.open(io.BytesIO(data)) as image:
            image.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
            image.save(temporary, format="PNG")
    temporary.replace(target)


def wardrobe(image, source, design, part):
    """Tint chart regions while keeping the fabric shading and exposed skin."""
    import numpy as np
    from PIL import Image, ImageColor, ImageFilter

    original = np.asarray(image, dtype=np.float32)
    edited = original.copy()
    r, g, b = original.transpose(2, 0, 1)
    gray = .2126 * r + .7152 * g + .0722 * b
    y, x = np.ogrid[:image.height, :image.width]
    x, y = x / image.width, y / image.height
    skin = (r > 84) & (r - g > 12) & (g - b > 8) & (r - b > 29)

    def rect(left, top, right, bottom):
        return (x >= left) & (x <= right) & (y >= top) & (y <= bottom)

    def fabric(mask, color, strength=1, contrast=.68):
        mask = mask & (gray > 11)
        if not mask.any():
            raise RuntimeError(f"Empty fabric mask for {source} ({part})")
        median = np.median(gray[mask])
        folds = np.clip(((gray + 18) / (median + 18)) ** contrast, .35, 1.46)
        tint = np.clip(folds[..., None] * np.array(ImageColor.getrgb(color)), 0, 255)
        edge = Image.fromarray(mask.astype(np.uint8) * 255).filter(ImageFilter.GaussianBlur(.55))
        weight = np.asarray(edge, dtype=np.float32)[..., None] * (strength / 255)
        edited[:] += weight * (tint - edited)

    if part == "head":
        scarf = design.get("scarf")
        if scarf:
            # The scarf islands are neutral woven cloth. Exclude the face and eye UVs.
            face = rect(.24, .13, .78, .59) | rect(.0, .83, .32, 1)
            fabric((gray > 73) & (np.max(original, axis=2) - np.min(original, axis=2) < 36) & ~face, scarf, .91)
        return Image.fromarray(np.uint8(np.clip(edited, 0, 255)))

    if source in MEN_SLEEVES:
        torso = rect(.318, .017, .693, .865)
        sleeves = rect(0, .438, 1, MEN_SLEEVES[source]) & ~torso
        collar_skin = rect(.43, .305, .58, .50) & skin
        top = (torso | (sleeves & ~skin)) & ~collar_skin
        pants = rect(0, 0, .312, .425) | rect(.703, 0, 1, .425)
        if source == "Male_Adult_06":
            # The two rolled sleeves end at different rows on this atlas.
            red_cuff = (r - g > 19) & (r - g > 2 * (g - b))
            top |= (rect(0, .55, .318, .742) | rect(.690, .55, 1, .847)) & red_cuff
        if source in {"Male_Adult_12", "Male_Adult_17"}:
            top &= gray < (149 if source == "Male_Adult_17" else 158)
    else:
        torso = rect(.301, .015, .700, .793)
        sleeves = rect(0, .290, 1, .539) & ~torso
        collar_skin = rect(.398, .389, .604, .642) & skin
        if source == "Female_Adult_04":
            collar_skin = rect(.439, .44, .562, .527) & skin
        elif source == "Female_Adult_05":
            # Keep the blue shirt under the jacket and recolor all of the pink outer fabric.
            collar_skin = rect(.408, .404, .596, .753) & (b > r)
        if source in WOMEN_SHORT_SLEEVES:
            sleeves &= ~skin
        top = (torso | sleeves) & ~collar_skin
        if source == "Female_Adult_06":
            top = rect(0, .284, 1, 1) | (torso & ~skin)
        pants = rect(0, .555, .327, 1) | rect(.668, .555, 1, 1)

    fabric(top, design["top"], .82)
    if pants_color := design.get("pants"):
        fabric(pants & ~skin & ~top, pants_color, .76)
    if tights := design.get("tights"):
        fabric(pants & skin, tights, .98, .47)
    # Cover the low front neckline on these tops with a fitted undershirt.
    if source == "Female_Adult_17":
        fabric(rect(.415, .473, .588, .574) & skin, "#c2baa9", .97, .50)
    return Image.fromarray(np.uint8(np.clip(edited, 0, 255)))


def prepare(profile_id):
    from PIL import Image

    folder = rig_folder(profile_id)
    if not (folder / "Actor.fbx").is_file():
        raise FileNotFoundError(folder / "Actor.fbx")
    design = MANIFEST["cast"][profile_id]
    target = texture_folder(profile_id)
    target.mkdir(parents=True, exist_ok=True)
    found = set()
    for file in folder.glob("*_color.png"):
        part = file.stem.split("_")[-2]
        found.add(part)
        with Image.open(file) as texture:
            texture.thumbnail((512, 512), Image.Resampling.LANCZOS)
            if part == "opacity":
                texture.save(target / file.name)
            else:
                image = wardrobe(texture.convert("RGB"), source_name(profile_id), design, part)
                image.save(target / (file.stem + ".jpg"), quality=88, optimize=True)
    if not {"body", "head"}.issubset(found):
        raise RuntimeError(f"Missing surface maps for {profile_id}: {folder}")


if __name__ == "__main__":
    catalog = ROOT / "webxr/public/media/AvatarCatalog.json"
    profiles = json.loads(catalog.read_text("utf-8-sig"))["entries"]
    ids = {entry["id"] for entry in profiles}
    if ids != MANIFEST["cast"].keys():
        raise RuntimeError("The student outfits and avatar catalog do not match.")
    jobs = [(source, file, blob) for source, files in MANIFEST["sources"].items() for file, blob in files.items()]
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(fetch_source, jobs))
    for profile in profiles:
        prepare(profile["id"])
    print(f"{len(ids)} student texture sets prepared for Blender.")
