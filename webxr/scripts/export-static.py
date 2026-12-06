"""Copy and compress approved NARA presentation assets for browser use."""
from pathlib import Path
import shutil

from PIL import Image


ROOT = Path(__file__).resolve().parents[2]
FINAL = ROOT / "NARA/Assets/FinalProject"
SOURCE = FINAL / "Resources/Nara"
DESTINATION = ROOT / "webxr/public/media"


def copy(origin, name):
    target = DESTINATION / name
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(origin, target)


for asset in ("AvatarCatalog.json", "SeatedMotion.bytes", "OverteMotion.bytes"):
    copy(SOURCE / asset, asset)
# Include local HY-Motion takes when available under the upstream license in the original project.
if (SOURCE / "LocalAudienceRaises.bytes").is_file():
    copy(SOURCE / "LocalAudienceRaises.bytes", "LocalAudienceRaises.bytes")
for asset in ("Inter-Regular.ttf", "Inter-Bold.ttf", "Inter-OFL.txt"):
    copy(SOURCE / "Fonts" / asset, f"fonts/{asset}")
for asset in ["Overte-Apache-2.0.txt", "Overte-NOTICE.txt"]:
    copy(FINAL.parent / "StreamingAssets/ThirdParty" / asset, f"credits/{asset}")
copy(FINAL / "Characters/Rocketbox/LICENSE-Microsoft-Rocketbox.md", "credits/Microsoft-Rocketbox-MIT.md")
copy(ROOT / "docs/ASSETS.md", "credits/ASSETS.md")

slides = DESTINATION / "slides"
slides.mkdir(parents=True, exist_ok=True)
for path in (SOURCE / "Slides").glob("slide_*.png"):
    with Image.open(path) as source:
        image = source.convert("RGB")
        image.thumbnail((1440, 900))
        image.save(slides / (path.stem + ".jpg"), quality=89, optimize=True)
print(f"Exported classroom assets and {len(list(slides.glob('*.jpg')))} sample slides.")
