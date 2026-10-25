import struct

# Exact float32 values from CUDA
normal_z = struct.unpack("f", struct.pack("I", 0x3f350417))[0]
pq_y = struct.unpack("f", struct.pack("I", 0xbfccccce))[0]

print(f"normal_z = {normal_z:.10f}")
print(f"pq_y = {pq_y:.10f}")
print(f"product = {normal_z * pq_y:.10f}")
print(f"product hex = {hex(struct.unpack('I', struct.pack('f', normal_z * pq_y))[0])}")
print(f"expected = {-normal_z * pq_y:.10f}")
print(f"expected hex = {hex(struct.unpack('I', struct.pack('f', -normal_z * pq_y))[0])}")

# Also check normal_x * pq_y
normal_x = struct.unpack("f", struct.pack("I", 0x3f3505ce))[0]
print(f"\nnormal_x = {normal_x:.10f}")
print(f"normal_x * pq_y = {normal_x * pq_y:.10f}")
print(f"normal_x * pq_y hex = {hex(struct.unpack('I', struct.pack('f', normal_x * pq_y))[0])}")