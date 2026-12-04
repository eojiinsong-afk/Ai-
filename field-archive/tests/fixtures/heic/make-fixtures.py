"""시험용 HEIC 2장 생성 (합성 이미지, 개인 사진 아님)"""
import sys
from PIL import Image
import pillow_heif
pillow_heif.register_heif_opener()
out = sys.argv[1]

def base(red_at):
    img = Image.new('RGB', (64, 48), (30, 60, 160))
    x0, y0 = red_at
    for x in range(x0, x0 + 16):
        for y in range(y0, y0 + 16):
            img.putpixel((x, y), (230, 40, 30))
    return img

# 1) 아이폰 세로 사진 흉내: 센서 방향(가로)으로 저장 + 회전 정보 6
#    빨간 블록은 저장 픽셀의 왼쪽 아래 → 바로 세우면 세로 48x64 의 왼쪽 위
img = base((0, 32))
exif = Image.Exif()
exif[0x0112] = 6
exif[0x010F] = 'Apple'
exif[0x0110] = 'iPhone 15 Pro'
exif[0x8769] = {0x9003: '2026:03:14 10:21:05', 0x9011: '+09:00', 0xA002: 64, 0xA003: 48}
exif[0x8825] = {1: 'N', 2: (37.0, 34.0, 46.56), 3: 'E', 4: (126.0, 58.0, 37.2)}
img.save(f'{out}/portrait-rot6.heic', format='HEIF', exif=exif.tobytes(), quality=95)

# 2) 정보 없는 가로 사진: 빨간 블록은 왼쪽 위
base((0, 0)).save(f'{out}/landscape-noexif.heic', format='HEIF', quality=95)
