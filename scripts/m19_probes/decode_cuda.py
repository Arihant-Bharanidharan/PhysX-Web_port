import struct

def decode(hex_val):
    return struct.unpack("f", struct.pack("I", hex_val))[0]

# CUDA values
print("localPointA_y:", decode(0x3eda28ee))
print("a_y:", decode(0xbf400000))
print("ap_y (CUDA):", decode(0x3f968a3c))
print("ap_y (expected):", decode(0x3eda28ee) - decode(0xbf400000))

print("\nlocalPointA_x:", decode(0x3f6147ff))
print("a_x:", decode(0x3f400000))
print("ap_x (CUDA):", decode(0x3e051ffc))
print("ap_x (expected):", decode(0x3f6147ff) - decode(0x3f400000))

print("\nlocalPointA_z:", decode(0x3f6147ae))
print("a_z:", decode(0x3f400000))
print("ap_z (CUDA):", decode(0x3e051eb8))
print("ap_z (expected):", decode(0x3f6147ae) - decode(0x3f400000))

# Check nom = dot(perNormal, ap)
perNormal_x = decode(0x3f90d013)
perNormal_y = decode(0xb4350417)
perNormal_z = decode(0xbf90d172)
ap_x = decode(0x3e051ffc)
ap_y = decode(0x3f968a3c)
ap_z = decode(0x3e051eb8)

nom = perNormal_x * ap_x + perNormal_y * ap_y + perNormal_z * ap_z
print(f"\nnom (from CUDA ap): {nom}")
print(f"nom hex: {hex(struct.unpack('I', struct.pack('f', nom))[0])}")

# Expected ap
ap_x_exp = decode(0x3f6147ff) - decode(0x3f400000)
ap_y_exp = decode(0x3eda28ee) - decode(0xbf400000)
ap_z_exp = decode(0x3f6147ae) - decode(0x3f400000)
nom_exp = perNormal_x * ap_x_exp + perNormal_y * ap_y_exp + perNormal_z * ap_z_exp
print(f"nom (expected ap): {nom_exp}")
print(f"nom hex: {hex(struct.unpack('I', struct.pack('f', nom_exp))[0])}")

# Check denom = dot(perNormal, ab)
# ab = [0, 1.5, 0]
denom = perNormal_y * 1.5
print(f"\ndenom (CUDA): {decode(0xb487c311)}")
print(f"denom (computed): {denom}")