from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

target = Path(__file__).resolve().parent
image = Image.new('RGBA', (512, 512), (0, 0, 0, 0))
draw = ImageDraw.Draw(image)
draw.rounded_rectangle((12, 12, 500, 500), radius=106, fill='#162d3b')
font = ImageFont.truetype(r'C:\Windows\Fonts\segoeuib.ttf', 272)
bounds = draw.textbbox((0, 0), 'ea', font=font)
x = (512 - (bounds[2] - bounds[0])) / 2 - bounds[0]
y = (512 - (bounds[3] - bounds[1])) / 2 - bounds[1] - 18
draw.text((x, y), 'ea', font=font, fill='#ffffff')
draw.rounded_rectangle((182, 387, 330, 406), radius=9, fill='#75c4a6')
image.save(target / 'icon.ico', sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
