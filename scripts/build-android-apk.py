#!/usr/bin/env python3
"""基于无名杀 Capacitor 原版 APK 注入仓库最新客户端代码并执行 APK Signature Scheme v2 签名。

用法：
    python scripts/build-android-apk.py --base-apk "D:\\Downloads\\noname.android.apk"
    python scripts/build-android-apk.py --verify-only "deploy\\noname-sanguosha-android.apk"
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import os
import struct
import sys
import zipfile
import zlib
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.x509.oid import NameOID

REPO_ROOT = Path(__file__).resolve().parent.parent

# 直接替换母包 assets/public/ 下的对应运行文件。
DIRECT_REPLACE_FILES = [
    "character/shenhua.js",
    "layout/default/layout.css",
    "mode/connect.js",
    "mode/doudizhu.js",
    "noname/game/index.js",
    "noname/library/element/client.js",
    "noname/library/element/player.js",
    "noname/library/index.js",
    "noname/library/init/index.js",
    "noname/ui/click/index.js",
    "noname/ui/create/menu/index.js",
    "noname/ui/create/menu/pages/cardPackMenu.js",
    "noname/ui/create/menu/pages/characterPackMenu.js",
    "noname/ui/create/menu/pages/otherMenu.js",
    "noname/ui/create/menu/pages/startMenu.js",
    "noname/ui/index.js",
]

APK_SIG_BLOCK_MAGIC = b"APK Sig Block 42"
APK_SIG_SCHEME_V2_BLOCK_ID = 0x7109871A
VERITY_PADDING_BLOCK_ID = 0x42726577
SIG_ALG_RSA_PKCS1_V1_5_WITH_SHA256 = 0x0103
CHUNK_SIZE = 1024 * 1024


def lp(data: bytes) -> bytes:
    """编码 uint32 小端长度前缀字段（APK Signature Scheme v2 通用格式）。"""
    return struct.pack("<I", len(data)) + data


def read_lp(buf: bytes, offset: int) -> tuple[bytes, int]:
    length = struct.unpack_from("<I", buf, offset)[0]
    start = offset + 4
    end = start + length
    if end > len(buf):
        raise ValueError(f"长度前缀字段越界: offset={offset}, length={length}, total={len(buf)}")
    return buf[start:end], end


def patch_init_index(raw: bytes) -> bytes:
    """精准修补母包自带的 noname/init/index.js，保留母包的 Vite 分块映射。"""
    text = raw.decode("utf-8")
    if "lib.baseForbidai = get$1(\"forbidai\").slice();" in text:
        return raw
    anchor = '  get$1("all").characters = [];'
    if text.count(anchor) != 1:
        raise RuntimeError(f"无法唯一匹配 noname/init/index.js 锚点（命中 {text.count(anchor)} 次）")
    patched = text.replace(
        anchor,
        '  lib.baseForbidai = get$1("forbidai").slice();\n' + anchor,
        1,
    )
    return patched.encode("utf-8")


def patch_ui_create_index(raw: bytes) -> bytes:
    """精准修补母包自带的 noname/ui/create/index.js，保留母包的 Vite 分块映射。"""
    text = raw.decode("utf-8")
    target_new = 'var bar = ui.create.div(".connect-room-bar", ui.window);'
    if target_new in text:
        return raw
    target_old = "var bar = ui.create.div(ui.window);"
    if text.count(target_old) != 1:
        raise RuntimeError(f"无法唯一匹配 noname/ui/create/index.js 锚点（命中 {text.count(target_old)} 次）")
    return text.replace(target_old, target_new, 1).encode("utf-8")


SURGICAL_PATCHES = {
    "assets/public/noname/init/index.js": patch_init_index,
    "assets/public/noname/ui/create/index.js": patch_ui_create_index,
}


def load_or_create_signing_key(key_path: Path, cert_path: Path) -> tuple[rsa.RSAPrivateKey, bytes]:
    """加载已有签名密钥，若不存在则自动生成 RSA-2048 密钥与 25 年有效期自签名证书。"""
    if key_path.exists() and cert_path.exists():
        private_key = serialization.load_pem_private_key(key_path.read_bytes(), password=None)
        if not isinstance(private_key, rsa.RSAPrivateKey):
            raise TypeError("签名私钥必须是 RSA 私钥")
        return private_key, cert_path.read_bytes()

    key_path.parent.mkdir(parents=True, exist_ok=True)
    cert_path.parent.mkdir(parents=True, exist_ok=True)

    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = datetime.datetime.now(datetime.timezone.utc)
    subject = x509.Name(
        [
            x509.NameAttribute(NameOID.COMMON_NAME, "Noname Sanguosha"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "shimu-huang666"),
            x509.NameAttribute(NameOID.ORGANIZATIONAL_UNIT_NAME, "sanguosha-android"),
        ]
    )
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(subject)
        .public_key(private_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=365 * 25))
        .sign(private_key, hashes.SHA256())
    )
    cert_der = cert.public_bytes(serialization.Encoding.DER)
    key_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    key_path.write_bytes(key_pem)
    cert_path.write_bytes(cert_der)
    print(f"已生成持久签名密钥: {key_path}")
    print(f"已生成自签名证书:   {cert_path}")
    return private_key, cert_der


def is_v1_sig_entry(name: str) -> bool:
    upper = name.upper()
    if not upper.startswith("META-INF/"):
        return False
    base = upper[len("META-INF/") :]
    if "/" in base:
        return False
    return base == "MANIFEST.MF" or base.endswith((".SF", ".RSA", ".DSA", ".EC"))


def build_aligned_unsigned_apk(base_apk: Path, unsigned_apk: Path) -> dict[str, int]:
    """流式复制未改动条目、替换/修补 16 个客户端文件，并对 STORED 条目执行 4 字节（.so 为 4096 字节）对齐。"""
    direct_map = {f"assets/public/{rel}": REPO_ROOT / rel for rel in DIRECT_REPLACE_FILES}
    for rel_apk, src_path in direct_map.items():
        if not src_path.is_file():
            raise FileNotFoundError(f"缺少仓库源文件: {src_path}")

    replaced = 0
    patched = 0
    copied = 0
    cd_records: list[bytes] = []

    unsigned_apk.parent.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(base_apk, "r") as z_in, open(base_apk, "rb") as raw_in, open(unsigned_apk, "wb") as out:
        for info in z_in.infolist():
            name = info.filename
            if is_v1_sig_entry(name):
                continue

            name_bytes = name.encode("utf-8")
            # 保留原始 DOS 时间戳与外部属性
            dos_time = (info.date_time[3] << 11) | (info.date_time[4] << 5) | (info.date_time[5] // 2)
            dos_date = ((info.date_time[0] - 1980) << 9) | (info.date_time[1] << 5) | info.date_time[2]
            flag_bits = info.flag_bits & ~0x0008  # 始终在本地头写入明确大小，不使用 Data Descriptor

            if name in direct_map or name in SURGICAL_PATCHES:
                if name in direct_map:
                    plain = direct_map[name].read_bytes()
                    replaced += 1
                else:
                    plain = SURGICAL_PATCHES[name](z_in.read(info))
                    patched += 1

                crc = zlib.crc32(plain) & 0xFFFFFFFF
                uncomp_size = len(plain)
                if info.compress_type == zipfile.ZIP_STORED:
                    method = zipfile.ZIP_STORED
                    payload = plain
                else:
                    method = zipfile.ZIP_DEFLATED
                    comp = zlib.compressobj(level=6, wbits=-zlib.MAX_WBITS)
                    payload = comp.compress(plain) + comp.flush()
                comp_size = len(payload)
                cd_extra = b""
                local_extra = b""
                create_version = info.create_version
                extract_version = max(info.extract_version, 20)
                comment_bytes = b""
            else:
                # 从原 APK 直接拷贝原始压缩数据，不重复解压/压缩 1.29 GB 音画素材。
                raw_in.seek(info.header_offset)
                lh = raw_in.read(30)
                sig, extract_version, _flg, method, _mt, _md, crc, comp_size, uncomp_size, nlen, elen = struct.unpack(
                    "<IHHHHHIIIHH", lh
                )
                if sig != 0x04034B50:
                    raise ValueError(f"无效的本地文件头签名: {name} @ {info.header_offset}")
                raw_in.seek(info.header_offset + 30 + nlen + elen)
                payload = None  # 流式分块拷贝
                cd_extra = info.extra or b""
                local_extra = b""
                create_version = info.create_version
                comment_bytes = info.comment or b""
                copied += 1

            local_header_offset = out.tell()

            # 对未压缩条目按 Android zipalign 规则做对齐（.so 按 4096 字节，其余按 4 字节）
            if method == zipfile.ZIP_STORED and uncomp_size > 0:
                align = 4096 if name.endswith(".so") else 4
                data_start = local_header_offset + 30 + len(name_bytes) + len(local_extra)
                pad_len = (align - (data_start % align)) % align
                if pad_len:
                    local_extra = local_extra + (b"\x00" * pad_len)

            local_header = struct.pack(
                "<IHHHHHIIIHH",
                0x04034B50,
                extract_version,
                flag_bits,
                method,
                dos_time,
                dos_date,
                crc,
                comp_size,
                uncomp_size,
                len(name_bytes),
                len(local_extra),
            )
            out.write(local_header)
            out.write(name_bytes)
            out.write(local_extra)

            if payload is not None:
                out.write(payload)
            else:
                remaining = comp_size
                while remaining > 0:
                    chunk = raw_in.read(min(CHUNK_SIZE, remaining))
                    if not chunk:
                        raise EOFError(f"读取母包数据提前结束: {name}")
                    out.write(chunk)
                    remaining -= len(chunk)

            cd_record = (
                struct.pack(
                    "<IHHHHHHIIIHHHHHII",
                    0x02014B50,
                    create_version,
                    extract_version,
                    flag_bits,
                    method,
                    dos_time,
                    dos_date,
                    crc,
                    comp_size,
                    uncomp_size,
                    len(name_bytes),
                    len(cd_extra),
                    len(comment_bytes),
                    0,
                    info.internal_attr,
                    info.external_attr,
                    local_header_offset,
                )
                + name_bytes
                + cd_extra
                + comment_bytes
            )
            cd_records.append(cd_record)

        cd_offset = out.tell()
        for rec in cd_records:
            out.write(rec)
        cd_size = out.tell() - cd_offset

        eocd = struct.pack(
            "<IHHHHIIH",
            0x06054B50,
            0,
            0,
            len(cd_records),
            len(cd_records),
            cd_size,
            cd_offset,
            0,
        )
        out.write(eocd)

    if replaced != len(DIRECT_REPLACE_FILES) or patched != len(SURGICAL_PATCHES):
        raise RuntimeError(
            f"注入文件数量不匹配: replaced={replaced}/{len(DIRECT_REPLACE_FILES)}, patched={patched}/{len(SURGICAL_PATCHES)}"
        )
    return {"copied": copied, "replaced": replaced, "patched": patched, "total": len(cd_records)}


def compute_v2_content_digest(fp, section1_end: int, cd_offset: int, eocd_offset: int, file_size: int) -> bytes:
    """按 AOSP APK Signature Scheme v2 规范计算 1 MiB 分块 Merkle 顶层 SHA-256 摘要。"""
    chunk_digests: list[bytes] = []

    def feed_range(start: int, length: int) -> None:
        fp.seek(start)
        remaining = length
        while remaining > 0:
            data = fp.read(min(CHUNK_SIZE, remaining))
            if not data:
                raise EOFError("计算 APK 摘要时遇到意外的文件结尾")
            h = hashlib.sha256()
            h.update(b"\xa5" + struct.pack("<I", len(data)))
            h.update(data)
            chunk_digests.append(h.digest())
            remaining -= len(data)

    # Section 1: ZIP Entries
    feed_range(0, section1_end)
    # Section 3: Central Directory
    feed_range(cd_offset, eocd_offset - cd_offset)
    # Section 4: EOCD（把其中的 Central Directory 偏移改写为 Signing Block 起始偏移）
    fp.seek(eocd_offset)
    eocd = bytearray(fp.read(file_size - eocd_offset))
    struct.pack_into("<I", eocd, 16, section1_end)
    h = hashlib.sha256()
    h.update(b"\xa5" + struct.pack("<I", len(eocd)))
    h.update(eocd)
    chunk_digests.append(h.digest())

    top = hashlib.sha256()
    top.update(b"\x5a" + struct.pack("<I", len(chunk_digests)))
    for d in chunk_digests:
        top.update(d)
    return top.digest()


def sign_apk_v2(unsigned_apk: Path, signed_apk: Path, private_key: rsa.RSAPrivateKey, cert_der: bytes) -> None:
    """对未签名且已对齐的 APK 写入 APK Signature Scheme v2 签名块。"""
    file_size = unsigned_apk.stat().st_size
    with open(unsigned_apk, "rb") as f:
        f.seek(max(0, file_size - 65557))
        tail = f.read()
        eocd_rel = tail.rfind(b"PK\x05\x06")
        if eocd_rel == -1:
            raise ValueError("未找到 ZIP EOCD 结尾记录")
        eocd_offset = max(0, file_size - 65557) + eocd_rel
        cd_size, cd_offset = struct.unpack_from("<II", tail, eocd_rel + 12)
        if cd_offset + cd_size != eocd_offset:
            raise ValueError("未签名 APK 的 Central Directory 与 EOCD 不连续")

        # 签名块直接插入在原 cd_offset 位置，因此 section1_end == 原 cd_offset
        content_digest = compute_v2_content_digest(f, cd_offset, cd_offset, eocd_offset, file_size)

        digests_bytes = lp(struct.pack("<I", SIG_ALG_RSA_PKCS1_V1_5_WITH_SHA256) + lp(content_digest))
        certs_bytes = lp(cert_der)
        additional_attrs = b""
        signed_data = lp(digests_bytes) + lp(certs_bytes) + lp(additional_attrs) + b"\x00\x00\x00\x00"

        signature = private_key.sign(signed_data, padding.PKCS1v15(), hashes.SHA256())
        signatures_bytes = lp(struct.pack("<I", SIG_ALG_RSA_PKCS1_V1_5_WITH_SHA256) + lp(signature))
        spki_der = private_key.public_key().public_bytes(
            encoding=serialization.Encoding.DER,
            format=serialization.PublicFormat.SubjectPublicKeyInfo,
        )

        signer_bytes = lp(signed_data) + lp(signatures_bytes) + lp(spki_der)
        v2_block_value = lp(lp(signer_bytes))
        v2_pair = struct.pack("<QI", 4 + len(v2_block_value), APK_SIG_SCHEME_V2_BLOCK_ID) + v2_block_value

        # 使用 0x42726577 填充 pair，使整个 APK Signing Block 大小为 4096 字节的整数倍
        base_total = 8 + len(v2_pair) + 8 + 16
        rem = base_total % 4096
        pad_total = 0 if rem == 0 else (4096 - rem)
        if 0 < pad_total < 12:
            pad_total += 4096
        pairs_bytes = v2_pair
        if pad_total > 0:
            pad_val_len = pad_total - 12
            pairs_bytes += struct.pack("<QI", 4 + pad_val_len, VERITY_PADDING_BLOCK_ID) + (b"\x00" * pad_val_len)

        block_size_field = len(pairs_bytes) + 8 + 16
        signing_block = (
            struct.pack("<Q", block_size_field)
            + pairs_bytes
            + struct.pack("<Q", block_size_field)
            + APK_SIG_BLOCK_MAGIC
        )
        assert len(signing_block) % 4096 == 0

        new_cd_offset = cd_offset + len(signing_block)
        f.seek(eocd_offset)
        new_eocd = bytearray(f.read(file_size - eocd_offset))
        struct.pack_into("<I", new_eocd, 16, new_cd_offset)

        with open(signed_apk, "wb") as out:
            # 1. ZIP Entries
            f.seek(0)
            remaining = cd_offset
            while remaining > 0:
                chunk = f.read(min(CHUNK_SIZE, remaining))
                out.write(chunk)
                remaining -= len(chunk)
            # 2. APK Signing Block
            out.write(signing_block)
            # 3. Central Directory
            f.seek(cd_offset)
            remaining = eocd_offset - cd_offset
            while remaining > 0:
                chunk = f.read(min(CHUNK_SIZE, remaining))
                out.write(chunk)
                remaining -= len(chunk)
            # 4. Updated EOCD
            out.write(new_eocd)


def verify_apk_v2(apk_path: Path, check_patches: bool = False) -> None:
    """独立校验 APK 的 ZIP 结构、resources.arsc 对齐以及 APK Signature Scheme v2 密码学签名。"""
    file_size = apk_path.stat().st_size
    with open(apk_path, "rb") as f:
        f.seek(max(0, file_size - 65557))
        tail = f.read()
        eocd_rel = tail.rfind(b"PK\x05\x06")
        if eocd_rel == -1:
            raise ValueError("校验失败：未找到 EOCD")
        eocd_offset = max(0, file_size - 65557) + eocd_rel
        cd_size, cd_offset = struct.unpack_from("<II", tail, eocd_rel + 12)
        if cd_offset + cd_size != eocd_offset:
            raise ValueError("校验失败：Central Directory 偏移/长度不一致")

        f.seek(cd_offset - 24)
        blk_size2, magic = struct.unpack("<Q16s", f.read(24))
        if magic != APK_SIG_BLOCK_MAGIC:
            raise ValueError(f"校验失败：未找到 APK Sig Block 42 魔数，实际={magic!r}")
        blk_start = cd_offset - blk_size2 - 8
        f.seek(blk_start)
        blk_size1 = struct.unpack("<Q", f.read(8))[0]
        if blk_size1 != blk_size2:
            raise ValueError("校验失败：Signing Block 首尾长度字段不一致")

        v2_data = None
        pos = 8
        while pos < blk_size2 - 16:
            plen, pid = struct.unpack("<QI", f.read(12))
            data = f.read(plen - 4)
            if pid == APK_SIG_SCHEME_V2_BLOCK_ID:
                v2_data = data
            pos += 8 + plen
        if v2_data is None:
            raise ValueError("校验失败：缺少 APK Signature Scheme v2 (0x7109871a) 数据块")

        signers, _ = read_lp(v2_data, 0)
        signer, _ = read_lp(signers, 0)
        signed_data, off = read_lp(signer, 0)
        sigs, off = read_lp(signer, off)
        pubkey_bytes, off = read_lp(signer, off)

        digests, soff = read_lp(signed_data, 0)
        certs, soff = read_lp(signed_data, soff)
        cert_der, _ = read_lp(certs, 0)
        cert = x509.load_der_x509_certificate(cert_der)

        spki = cert.public_key().public_bytes(
            encoding=serialization.Encoding.DER,
            format=serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        if pubkey_bytes != spki:
            raise ValueError("校验失败：signer 公钥与证书公钥不一致")

        d_item, _ = read_lp(digests, 0)
        d_alg = struct.unpack_from("<I", d_item, 0)[0]
        expected_digest, _ = read_lp(d_item, 4)
        if d_alg != SIG_ALG_RSA_PKCS1_V1_5_WITH_SHA256:
            raise ValueError(f"不支持的摘要算法 ID: 0x{d_alg:04x}")

        s_item, _ = read_lp(sigs, 0)
        s_alg = struct.unpack_from("<I", s_item, 0)[0]
        sig_bytes, _ = read_lp(s_item, 4)
        if s_alg != SIG_ALG_RSA_PKCS1_V1_5_WITH_SHA256:
            raise ValueError(f"不支持的签名算法 ID: 0x{s_alg:04x}")

        cert.public_key().verify(sig_bytes, signed_data, padding.PKCS1v15(), hashes.SHA256())
        actual_digest = compute_v2_content_digest(f, blk_start, cd_offset, eocd_offset, file_size)
        if actual_digest != expected_digest:
            raise ValueError("校验失败：APK 内容分块 SHA-256 摘要不匹配")

        # 校验 ZIP 对齐与关键文件
        with zipfile.ZipFile(apk_path, "r") as z:
            res = z.getinfo("resources.arsc")
            if res.compress_type != zipfile.ZIP_STORED:
                raise ValueError("校验失败：resources.arsc 必须未压缩（STORED）")
            f.seek(res.header_offset)
            _, _, _, _, _, _, _, _, _, nlen, elen = struct.unpack("<IHHHHHIIIHH", f.read(30))
            res_data_off = res.header_offset + 30 + nlen + elen
            if res_data_off % 4 != 0:
                raise ValueError(f"校验失败：resources.arsc 未按 4 字节对齐 (offset={res_data_off})")

            if check_patches:
                shenhua = z.read("assets/public/character/shenhua.js").decode("utf-8")
                assert 'skills: ["huoshou", "zaiqi", "twqiushou"]' in shenhua, "孟获技能补丁未生效"
                connect_js = z.read("assets/public/mode/connect.js").decode("utf-8")
                assert "wss://sanguosha.shimuhuangkq.cn/ws" in connect_js, "固定大厅地址未生效"
                init_js = z.read("assets/public/noname/init/index.js").decode("utf-8")
                assert 'lib.baseForbidai = get$1("forbidai").slice();' in init_js, "init/index.js 补丁未生效"
                create_js = z.read("assets/public/noname/ui/create/index.js").decode("utf-8")
                assert 'ui.create.div(".connect-room-bar", ui.window)' in create_js, "等待水印 class 补丁未生效"
                assert '_virtual/index4.js' in create_js, "母包 Vite 分块映射被破坏"
                game_js = z.read("assets/public/noname/game/index.js").decode("utf-8")
                assert "startOnlineReplaySync" in game_js and "toggleDiscussionTime" in game_js, "核心联机功能缺失"

    print(f"APK 验签通过: {apk_path}")
    print(f"  大小: {file_size:,} 字节")
    print(f"  证书: {cert.subject.rfc4514_string()}")
    print(f"  v2 摘要 (SHA-256): {actual_digest.hex()}")
    print(f"  Signing Block 大小: {cd_offset - blk_start} 字节 (4096 对齐: {(cd_offset - blk_start) % 4096 == 0})")
    print(f"  resources.arsc: STORED, offset={res_data_off} (mod 4 == 0)")


def main() -> int:
    parser = argparse.ArgumentParser(description="二次打包无名杀原生 APK 并执行 APK Signature Scheme v2 签名")
    parser.add_argument("--base-apk", type=Path, default=Path(r"D:\Downloads\noname.android.apk"), help="原版 APK 母包路径")
    parser.add_argument(
        "--output",
        type=Path,
        default=REPO_ROOT / "deploy" / "noname-sanguosha-android.apk",
        help="输出的签名 APK 路径",
    )
    parser.add_argument(
        "--key",
        type=Path,
        default=REPO_ROOT / "deploy" / "noname-release-key.pem",
        help="持久化 RSA-2048 签名私钥路径（不在 Git 跟踪范围内）",
    )
    parser.add_argument(
        "--cert",
        type=Path,
        default=REPO_ROOT / "deploy" / "noname-release-cert.der",
        help="持久化自签名证书路径（DER 格式）",
    )
    parser.add_argument("--verify-only", type=Path, help="仅验证指定 APK 的 v2 签名与对齐")
    args = parser.parse_args()

    if args.verify_only:
        verify_apk_v2(args.verify_only, check_patches=False)
        return 0

    if not args.base_apk.is_file():
        print(f"错误：找不到母包 {args.base_apk}", file=sys.stderr)
        return 1

    private_key, cert_der = load_or_create_signing_key(args.key, args.cert)
    unsigned_tmp = args.output.with_suffix(".unsigned.tmp.apk")
    try:
        print(f"1/3 注入最新客户端代码并重对齐 ZIP: {args.base_apk} -> {args.output}")
        stats = build_aligned_unsigned_apk(args.base_apk, unsigned_tmp)
        print(
            f"    完成：保留 {stats['copied']} 个母包条目，替换 {stats['replaced']} 个文件，精准修补 {stats['patched']} 个文件"
        )
        print("2/3 生成 APK Signature Scheme v2 签名...")
        sign_apk_v2(unsigned_tmp, args.output, private_key, cert_der)
        print("3/3 独立验签与关键补丁核对...")
        verify_apk_v2(args.output, check_patches=True)
    finally:
        if unsigned_tmp.exists():
            os.remove(unsigned_tmp)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
