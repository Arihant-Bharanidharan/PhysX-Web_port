// Copyright (c) 2001-2004 NovodeX AG. All rights reserved.
// Copyright (c) 2004-2008 AGEIA Technologies, Inc. All rights reserved.
// SPDX-FileCopyrightText: Copyright (c) 2008-2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

#include "geomutils/PxContactBuffer.h"
#include "GuVecBox.h"
#include "GuVecCapsule.h"
#include "GuContactMethodImpl.h"
#include "GuPCMContactGen.h"
#include "GuPCMShapeConvex.h"
#include "GuGJKPenetration.h"
#include "GuEPA.h"
#include "GuPCMContactCapsuleBoxTrace.h"
#if defined(PXW_M19_PCM_TRACE)
#include <cstdio>
#include <cmath>
#include <cstring>
#endif

using namespace physx;
using namespace Gu;
using namespace aos;

#if defined(PXW_M19_PCM_TRACE)
namespace physx
{
namespace Gu
{
thread_local const char* gPxwM19PcmTraceFixture = NULL;
}
}
namespace
{
const char* m19TraceFixtureId(const PxTransform& capsulePose, const PxTransform& boxPose,
	const PxCapsuleGeometry& capsule, const PxBoxGeometry& box)
{
	// The native shape-snapshot corpus supplies an explicit thread-local label.
	// It is test-only (PXW_M19_PCM_TRACE) and avoids coupling coverage to world
	// coordinates, which is essential for the translated and rotated corpus rows.
	if(Gu::gPxwM19PcmTraceFixture)
		return Gu::gPxwM19PcmTraceFixture;
	if(PxAbs(capsule.radius - 0.4f) >= 1e-5f || PxAbs(capsule.halfHeight - 0.8f) >= 1e-5f ||
		PxAbs(box.halfExtents.x - 0.75f) >= 1e-5f || PxAbs(box.halfExtents.y - 0.75f) >= 1e-5f || PxAbs(box.halfExtents.z - 0.75f) >= 1e-5f ||
		PxAbs(boxPose.p.y) >= 1e-5f || PxAbs(boxPose.p.z) >= 1e-5f || PxAbs(capsulePose.p.z) >= 1e-5f)
		return NULL;
	const PxReal base = boxPose.p.x;
	if(PxAbs(base - 300.0f) < 1e-5f && PxAbs(capsulePose.p.x - (base + 0.5f)) < 1e-5f && PxAbs(capsulePose.p.y - 0.5f) < 1e-5f) return "known-live-one-vs-two";
	if(PxAbs(base - 500.0f) < 1e-5f && PxAbs(capsulePose.p.x - (base + 0.98f)) < 1e-4f && PxAbs(capsulePose.p.y) < 1e-5f) return "face-dominant";
	if(PxAbs(base - 510.0f) < 1e-5f && PxAbs(capsulePose.p.x - (base + 0.98f)) < 1e-4f && PxAbs(capsulePose.p.y - 0.98f) < 1e-4f) return "edge-dominant";
	if(PxAbs(base - 520.0f) < 1e-5f && PxAbs(capsulePose.p.x - base) < 1e-5f && PxAbs(capsulePose.p.y - 1.47f) < 1e-4f) return "endcap";
	if(PxAbs(base - 530.0f) < 1e-5f && PxAbs(capsulePose.p.x - (base + 0.98f)) < 1e-4f && PxAbs(capsulePose.p.y - 0.35f) < 1e-4f) return "side-contact";
	if(PxAbs(base - 540.0f) < 1e-5f && PxAbs(capsulePose.p.x - (base + 0.1f)) < 1e-4f && PxAbs(capsulePose.p.y) < 1e-5f) return "deep-penetration";
	if(PxAbs(base - 550.0f) < 1e-5f && PxAbs(capsulePose.p.x - (base + 1.18f)) < 1e-4f && PxAbs(capsulePose.p.y) < 1e-5f) return "contact-offset-only";
	if(PxAbs(base - 560.0f) < 1e-5f && PxAbs(capsulePose.p.x - (base + 2.0f)) < 1e-4f && PxAbs(capsulePose.p.y) < 1e-5f) return "separated";
	return NULL;
}

bool firstM19TraceForFixture(const char* fixture)
{
	// Explicit corpus labels are emitted once per synchronous reference call by
	// the test harness.  The legacy coordinate-selected fixtures retain their
	// original one-shot mask behavior below.
	if(Gu::gPxwM19PcmTraceFixture)
		return true;
	static PxU32 emitted = 0;
	const char* const names[] = {"known-live-one-vs-two", "face-dominant", "edge-dominant", "endcap", "side-contact", "deep-penetration", "contact-offset-only", "separated"};
	for(PxU32 i = 0; i < PX_ARRAY_SIZE(names); ++i)
		if(std::strcmp(fixture, names[i]) == 0)
		{
			const PxU32 mask = 1u << i;
			if(emitted & mask) return false;
			emitted |= mask;
			return true;
		}
	return false;
}

class M19PcmTraceScope
{
public:
	M19PcmTraceScope(const char* fixture) : mPrevious(Gu::gPxwM19PcmTraceFixture) { Gu::gPxwM19PcmTraceFixture = fixture; }
	~M19PcmTraceScope() { Gu::gPxwM19PcmTraceFixture = mPrevious; }
private:
	const char* mPrevious;
};

const char* activeM19TraceFixture()
{
	return Gu::gPxwM19PcmTraceFixture;
}

const char* traceGjkStatusName(GjkStatus status)
{
	switch(status)
	{
		case GJK_NON_INTERSECT: return "GJK_NON_INTERSECT";
		case GJK_CLOSE: return "GJK_CLOSE";
		case GJK_CONTACT: return "GJK_CONTACT";
		case GJK_UNDEFINED: return "GJK_UNDEFINED";
		case GJK_DEGENERATE: return "GJK_DEGENERATE";
		case EPA_CONTACT: return "EPA_CONTACT";
		case EPA_DEGENERATE: return "EPA_DEGENERATE";
		case EPA_FAIL: return "EPA_FAIL";
		default: return "UNKNOWN";
	}
}

void traceM19Vec(const char* fixture, const char* key, const Vec3VArg value, const char* space)
{
	PxVec3 v;
	V3StoreU(value, v);
	PxU32 bits[3];
	std::memcpy(&bits[0], &v.x, sizeof(PxU32)); std::memcpy(&bits[1], &v.y, sizeof(PxU32)); std::memcpy(&bits[2], &v.z, sizeof(PxU32));
	std::fprintf(stderr, "M19PCM|fixture=%s|%s_space=%s|%s=(%.9g,%.9g,%.9g)|%s_bits=%08x,%08x,%08x\n",
		fixture, key, space, key, double(v.x), double(v.y), double(v.z), key, bits[0], bits[1], bits[2]);
}

void traceM19ManifoldCandidate(const char* fixture, const char* stage, PxU32 index, const PersistentContact& contact)
{
	PxVec3 pointA, pointB, normal;
	V3StoreU(contact.mLocalPointA, pointA); V3StoreU(contact.mLocalPointB, pointB);
	V3StoreU(Vec3V_From_Vec4V(contact.mLocalNormalPen), normal);
	PxReal penetration = 0.0f; FStore(V4GetW(contact.mLocalNormalPen), &penetration);
	std::fprintf(stderr, "M19PCM|fixture=%s|stage=%s|id=%u|point_a_capsule_local=(%.9g,%.9g,%.9g)|point_b_box_local=(%.9g,%.9g,%.9g)|normal_box_local=(%.9g,%.9g,%.9g)|penetration_or_distance=%.9g\n",
		fixture, stage, unsigned(index), double(pointA.x), double(pointA.y), double(pointA.z), double(pointB.x), double(pointB.y), double(pointB.z),
		double(normal.x), double(normal.y), double(normal.z), double(penetration));
}
}
#endif

static bool fullContactsGenerationCapsuleBox(const CapsuleV& capsule, const BoxV& box, const PxVec3& halfExtents, const PxMatTransformV& aToB, const PxTransformV& transf0, const PxTransformV& transf1,
											PersistentContact* manifoldContacts, PxU32& numContacts, PxContactBuffer& contactBuffer, PersistentContactManifold& manifold, Vec3V& normal, const Vec3VArg closest,
											PxReal boxMargin, const FloatVArg contactDist, bool doOverlapTest, PxReal toleranceScale, PxRenderOutput* renderOutput)
{
	PolygonalData polyData;
	PCMPolygonalBox polyBox(halfExtents);
	polyBox.getPolygonalData(&polyData);

	const Mat33V identity = M33Identity();
	SupportLocalImpl<BoxV> map(box, transf1, identity, identity);

	PxU32 origContacts = numContacts;
	if(!generateCapsuleBoxFullContactManifold(capsule, polyData, &map, aToB, manifoldContacts, numContacts, contactDist, normal, closest, boxMargin, doOverlapTest, toleranceScale, renderOutput))
		return false;
	#if defined(PXW_M19_PCM_TRACE)
	const char* const traceFixture = activeM19TraceFixture();
	const bool traceM19 = traceFixture != NULL;
	if(traceM19)
	{
		std::fprintf(stderr, "M19PCM|fixture=%s|stage=manifold_candidates|count_before_gjk_witness_discard=%u|face_or_ee_candidates_after_witness=%u|source_order=GJK_EPA_witness_then_VF_then_EE\n",
			traceFixture,
			unsigned(numContacts), unsigned(numContacts - origContacts));
		for(PxU32 i = 0; i < numContacts; ++i) traceM19ManifoldCandidate(traceFixture, "pre_reduction_candidate", i, manifoldContacts[i]);
	}
	#endif

	//EPA has contacts and we have new contacts, we discard the EPA contacts
	if(origContacts != 0 && numContacts != origContacts)
	{
		numContacts--;
		manifoldContacts++;
	}
	#if defined(PXW_M19_PCM_TRACE)
	const PxU32 countBeforeReduction = numContacts;
	const PxU32 contactsBeforeEmission = contactBuffer.count;
	if(traceM19)
		std::fprintf(stderr, "M19PCM|fixture=%s|stage=witness_candidate_policy|generated_candidates_including_gjk_epa=%u|candidates_passed_to_reducer=%u|discarded_gjk_epa_witness=%s\n",
			traceFixture, unsigned(countBeforeReduction + (origContacts != 0 && countBeforeReduction > 0 ? 1u : 0u)), unsigned(countBeforeReduction),
			(origContacts != 0 && countBeforeReduction > 0) ? "true" : "false");
	#endif

	manifold.addBatchManifoldContacts2(manifoldContacts, numContacts);
	#if defined(PXW_M19_PCM_TRACE)
	if(traceM19)
	{
		std::fprintf(stderr, "M19PCM|fixture=%s|stage=reduction|input_candidates=%u|retained_manifold_contacts=%u|reduction_limit=2\n",
			traceFixture,
			unsigned(countBeforeReduction), unsigned(manifold.getNumContacts()));
		for(PxU32 i = 0; i < manifold.getNumContacts(); ++i) traceM19ManifoldCandidate(traceFixture, "retained_contact", i, manifold.getContactPoint(i));
	}
	#endif
		
	normal = transf1.rotate(normal);
		
	manifold.addManifoldContactsToContactBuffer(contactBuffer, normal, normal, transf0, capsule.radius, contactDist);
	#if defined(PXW_M19_PCM_TRACE)
	if(traceM19)
	{
		std::fprintf(stderr, "M19PCM|fixture=%s|stage=final_emission|final_contact_count=%u|trace_input_candidates=%u\n",
			traceFixture,
			unsigned(contactBuffer.count - contactsBeforeEmission), unsigned(countBeforeReduction));
		for(PxU32 i = contactsBeforeEmission; i < contactBuffer.count; ++i)
		{
			const PxContactPoint& point = contactBuffer.contacts[i];
			std::fprintf(stderr, "M19PCM|fixture=%s|stage=final_contact|id=%u|space=WORLD|position=(%.9g,%.9g,%.9g)|normal=(%.9g,%.9g,%.9g)|separation=%.9g\n",
				traceFixture, unsigned(i - contactsBeforeEmission), double(point.point.x), double(point.point.y), double(point.point.z),
				double(point.normal.x), double(point.normal.y), double(point.normal.z), double(point.separation));
		}
	}
	#endif
	
	return true;	
}

bool Gu::pcmContactCapsuleBox(GU_CONTACT_METHOD_ARGS)
{
	PX_UNUSED(renderOutput);
	PX_ASSERT(transform1.q.isSane());
	PX_ASSERT(transform0.q.isSane());

	const PxCapsuleGeometry& shapeCapsule = checkedCast<PxCapsuleGeometry>(shape0);
	const PxBoxGeometry& shapeBox = checkedCast<PxBoxGeometry>(shape1);

	PersistentContactManifold& manifold = cache.getManifold();
	PxPrefetchLine(&manifold, 256);

	const Vec3V boxExtents = V3LoadU(shapeBox.halfExtents);

	const FloatV contactDist = FLoad(params.mContactDistance);

	const PxTransformV transf0 = loadTransformA(transform0);
	const PxTransformV transf1 = loadTransformA(transform1);

	const PxTransformV curRTrans = transf1.transformInv(transf0);
	const PxMatTransformV aToB_(curRTrans);

	const FloatV capsuleRadius = FLoad(shapeCapsule.radius);
	const FloatV capsuleHalfHeight = FLoad(shapeCapsule.halfHeight);

	const PxU32 initialContacts = manifold.mNumContacts;

	const PxReal toleranceLength = params.mToleranceLength;
	const FloatV boxMargin = CalculatePCMBoxMargin(boxExtents, toleranceLength);
	#if defined(PXW_M19_PCM_TRACE)
	const char* const selectedTraceFixture = m19TraceFixtureId(transform0, transform1, shapeCapsule, shapeBox);
	const bool traceM19 = selectedTraceFixture != NULL && firstM19TraceForFixture(selectedTraceFixture);
	// Keep the opt-in trace fixture-scoped, including corpus rows, so reference
	// selection, VF/EE generation, witness discard, reduction, and final output
	// can be compared on the same ordered native fixtures.
	const bool verboseM19 = traceM19;
	M19PcmTraceScope traceScope(verboseM19 ? selectedTraceFixture : NULL);
	if(traceM19)
	{
		PxReal traceBoxMargin = 0.0f; FStore(boxMargin, &traceBoxMargin);
		std::fprintf(stderr, "M19PCM|fixture=%s|stage=input|order=canonical-capsule-box|capsule_world_position=(%.9g,%.9g,%.9g)|capsule_world_rotation_xyzw=(%.9g,%.9g,%.9g,%.9g)|box_world_position=(%.9g,%.9g,%.9g)|box_world_rotation_xyzw=(%.9g,%.9g,%.9g,%.9g)|radius=%.9g|half_height=%.9g|box_half_extents=(%.9g,%.9g,%.9g)|contact_distance=%.9g|initial_contacts=%u|initial_warm_start_points=%u|capsule_margin=%.9g|pcm_box_margin=%.9g|GJK_iterations=unavailable|EPA_iterations=unavailable|simplex_vertices=private_unobserved\n",
			selectedTraceFixture,
			double(transform0.p.x), double(transform0.p.y), double(transform0.p.z), double(transform0.q.x), double(transform0.q.y), double(transform0.q.z), double(transform0.q.w),
			double(transform1.p.x), double(transform1.p.y), double(transform1.p.z), double(transform1.q.x), double(transform1.q.y), double(transform1.q.z), double(transform1.q.w),
			double(shapeCapsule.radius), double(shapeCapsule.halfHeight), double(shapeBox.halfExtents.x), double(shapeBox.halfExtents.y), double(shapeBox.halfExtents.z),
			double(params.mContactDistance), unsigned(initialContacts), unsigned(manifold.mNumWarmStartPoints), double(shapeCapsule.radius), double(traceBoxMargin));
		traceM19Vec(selectedTraceFixture, "relative_translation", curRTrans.p, "BOX_LOCAL");
	}
	#endif
	
	const FloatV minMargin = FMin(boxMargin, capsuleRadius);

	const FloatV projectBreakingThreshold = FMul(minMargin, FLoad(0.8f));
	
	const FloatV refreshDist = FAdd(contactDist, capsuleRadius);
	//refreshContactPoints remove invalid contacts from the manifold and update the number correspondingly
	manifold.refreshContactPoints(aToB_, projectBreakingThreshold, refreshDist);

	const bool bLostContacts = (manifold.mNumContacts != initialContacts);

	if(bLostContacts || manifold.invalidate_SphereCapsule(curRTrans, minMargin))	
	{
		GjkStatus status = manifold.mNumContacts > 0 ? GJK_UNDEFINED : GJK_NON_INTERSECT;

		manifold.setRelativeTransform(curRTrans);
		const PxMatTransformV aToB(curRTrans);
		
		const BoxV box(transf1.p, boxExtents);
		//transform capsule into the local space of box
		const CapsuleV capsule(aToB.p, aToB.rotate(V3Scale(V3UnitX(), capsuleHalfHeight)), capsuleRadius);
		#if defined(PXW_M19_PCM_TRACE)
		if(traceM19)
		{
			traceM19Vec(selectedTraceFixture, "capsule_segment_p0", capsule.p0, "BOX_LOCAL"); traceM19Vec(selectedTraceFixture, "capsule_segment_p1", capsule.p1, "BOX_LOCAL");
		}
		#endif
		const LocalConvex<CapsuleV> convexA(capsule);
		const LocalConvex<BoxV> convexB(box);
		GjkOutput output;

		const Vec3V initialSearchDir = V3Sub(capsule.getCenter(), box.getCenter());
		status = gjkPenetration<LocalConvex<CapsuleV>, LocalConvex<BoxV> >(convexA, convexB, initialSearchDir, contactDist, true, 
			manifold.mAIndice, manifold.mBIndice, manifold.mNumWarmStartPoints, output);
		#if defined(PXW_M19_PCM_TRACE)
		if(traceM19)
		{
			std::fprintf(stderr, "M19PCM|fixture=%s|stage=gjk|status=%s|status_id=%d|epa_will_run=%s|contact_distance=%.9g|take_core_shape=true|warm_start_points_after_gjk=%u|witness_valid=%s\n",
				selectedTraceFixture,
				traceGjkStatusName(status), int(status), status == EPA_CONTACT ? "true" : "false", double(params.mContactDistance), unsigned(manifold.mNumWarmStartPoints),
				(status == GJK_CONTACT || status == GJK_CLOSE) ? "true" : "false");
			traceM19Vec(selectedTraceFixture, "initial_search_direction", initialSearchDir, "MIXED_INPUT_FRAME_capsule_relative_box_world");
			if(status == GJK_CONTACT || status == GJK_CLOSE)
			{
				traceM19Vec(selectedTraceFixture, "gjk_witness_a", output.closestA, "BOX_LOCAL");
				traceM19Vec(selectedTraceFixture, "gjk_witness_b", output.closestB, "BOX_LOCAL");
				traceM19Vec(selectedTraceFixture, "gjk_normal", output.normal, "BOX_LOCAL");
				PxReal depth = 0.0f; FStore(output.penDep, &depth);
				std::fprintf(stderr, "M19PCM|fixture=%s|stage=gjk_result|distance_or_penetration=%.9g\n", selectedTraceFixture, double(depth));
			}
		}
		#endif

		PersistentContact* manifoldContacts = PX_CP_TO_PCP(contactBuffer.contacts);
		PxU32 numContacts = 0;
		bool doOverlapTest = false;
		if(status == GJK_NON_INTERSECT)
		{
			return false;
		}
		else if(status == GJK_DEGENERATE)
		{
			return fullContactsGenerationCapsuleBox(capsule, box, shapeBox.halfExtents, aToB, transf0, transf1, manifoldContacts, numContacts, contactBuffer,
				manifold, output.normal, output.closestB, box.getMarginF(), contactDist, true, params.mToleranceLength, renderOutput);
		}
		else 
		{
			if(status == GJK_CONTACT)
			{
				const Vec3V localPointA = aToB.transformInv(output.closestA);//curRTrans.transformInv(closestA);
				const Vec4V localNormalPen = V4SetW(Vec4V_From_Vec3V(output.normal), output.penDep);
				//Add contact to contact stream
				manifoldContacts[numContacts].mLocalPointA = localPointA;
				manifoldContacts[numContacts].mLocalPointB = output.closestB;
				manifoldContacts[numContacts++].mLocalNormalPen = localNormalPen;
			}
			else
			{
				PX_ASSERT(status == EPA_CONTACT);
	
				status = epaPenetration(convexA, convexB, manifold.mAIndice, manifold.mBIndice, manifold.mNumWarmStartPoints, 
						 true, FLoad(toleranceLength), output);
				#if defined(PXW_M19_PCM_TRACE)
				if(traceM19)
				{
					std::fprintf(stderr, "M19PCM|fixture=%s|stage=epa|invoked=true|status=%s|status_id=%d\n", selectedTraceFixture, traceGjkStatusName(status), int(status));
					traceM19Vec(selectedTraceFixture, "epa_witness_a", output.closestA, "BOX_LOCAL");
					traceM19Vec(selectedTraceFixture, "witness_b", output.closestB, "BOX_LOCAL");
					traceM19Vec(selectedTraceFixture, "epa_normal", output.normal, "BOX_LOCAL");
					PxReal depth = 0.0f; FStore(output.penDep, &depth);
					std::fprintf(stderr, "M19PCM|fixture=%s|stage=epa_result|penetration_depth=%.9g\n", selectedTraceFixture, double(depth));
				}
				#endif
				if(status == EPA_CONTACT)
				{
					const Vec3V localPointA = aToB.transformInv(output.closestA);//curRTrans.transformInv(closestA);
					const Vec4V localNormalPen = V4SetW(Vec4V_From_Vec3V(output.normal), output.penDep);
					//Add contact to contact stream
					manifoldContacts[numContacts].mLocalPointA = localPointA;
					manifoldContacts[numContacts].mLocalPointB = output.closestB;
					manifoldContacts[numContacts++].mLocalNormalPen = localNormalPen;
				}
				else
				{
					doOverlapTest = true;
				}
			}
			
			if(initialContacts == 0 || bLostContacts || doOverlapTest)
			{
				return fullContactsGenerationCapsuleBox(capsule, box, shapeBox.halfExtents, aToB, transf0, transf1, manifoldContacts, numContacts, contactBuffer, manifold, output.normal, 
					output.closestB, box.getMarginF(), contactDist, doOverlapTest, params.mToleranceLength, renderOutput);
			}
			else
			{
				//The contacts is either come from GJK or EPA
				const FloatV replaceBreakingThreshold = FMul(minMargin, FLoad(0.1f));
				const Vec4V localNormalPen = V4SetW(Vec4V_From_Vec3V(output.normal), output.penDep);
				manifold.addManifoldPoint2(curRTrans.transformInv(output.closestA), output.closestB, localNormalPen, replaceBreakingThreshold);
				
				const Vec3V normal = transf1.rotate(output.normal);
				manifold.addManifoldContactsToContactBuffer(contactBuffer, normal, normal, transf0, capsuleRadius, contactDist);
			
				return true;
			}
		}
	}
	else if(manifold.getNumContacts() > 0)
	{
		const Vec3V worldNormal = manifold.getWorldNormal(transf1);
		manifold.addManifoldContactsToContactBuffer(contactBuffer, worldNormal, worldNormal, transf0, capsuleRadius, contactDist);
		return true;
	}

	return false;
}
