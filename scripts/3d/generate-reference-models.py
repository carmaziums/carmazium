#!/usr/bin/env python3
"""Original neutral CarMazium reference geometry; Blender 4.3+.

Run: blender --background --factory-startup --python-exit-code 1 --python scripts/3d/generate-reference-models.py -- --models motorcycle-v1 --evidence /absolute/scratch/evidence
No third-party mesh, photograph or texture is used. Existing project licensing applies.
"""
import argparse
import hashlib
import importlib.util
import json
import math
import struct
import sys
from collections import defaultdict
from pathlib import Path
import bpy
import bmesh
from mathutils import Vector

REPO = Path(__file__).resolve().parents[2]
MODEL_ID, ZONES, MATERIALS = "", {}, {}
COORDINATES = {"up":"+Y","front":"+Z","right":"+X","units":"metres","origin":"xz-centred-ground"}
PROVENANCE = {
    "authoring":"Original procedural geometry authored for CarMazium.",
    "source":"scripts/3d/generate-reference-models.py",
    "thirdPartyMeshes":False,"textures":False,
    "license":"LicenseRef-CarMazium-Original-Reference-Models",
    "licenseNote":"Existing CarMazium repository ownership and licensing apply. No new public licence is granted.",
}

def material(name, color, metallic=0.0, roughness=0.4, emission=0.0):
    mat=bpy.data.materials.new(name); mat.use_nodes=True
    mat.diffuse_color=(*color,1); mat.use_backface_culling=False
    bsdf=mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value=(*color,1)
    bsdf.inputs["Metallic"].default_value=metallic
    bsdf.inputs["Roughness"].default_value=roughness
    if emission:
        bsdf.inputs["Emission Color"].default_value=(*color,1)
        bsdf.inputs["Emission Strength"].default_value=emission
    return mat

def reset(model_id):
    global MODEL_ID,ZONES,MATERIALS
    MODEL_ID,ZONES=model_id,{}
    bpy.ops.object.select_all(action="SELECT"); bpy.ops.object.delete(use_global=False)
    for collection in (bpy.data.meshes,bpy.data.materials,bpy.data.curves,bpy.data.cameras,bpy.data.lights):
        for item in list(collection):
            if item.users==0: collection.remove(item)
    MATERIALS={
        "silver":material("Satin silver",(.57,.64,.68),.62,.29),
        "pearl":material("Light habitation body",(.84,.87,.87),.16,.35),
        "dark":material("Graphite trim",(.055,.065,.078),.25,.38),
        "rubber":material("Solid tyre rubber",(.022,.026,.030),0,.76),
        "metal":material("Brushed bright metal",(.67,.72,.75),.88,.25),
        "glass":material("Opaque smoked glass",(.028,.075,.098),.42,.16),
        "seat":material("Seat upholstery",(.035,.044,.051),0,.66),
        "white":material("Frosted headlamp",(.83,.92,.98),.18,.20,.12),
        "red":material("Red rear lamp",(.67,.018,.025),.22,.22),
        "amber":material("Amber indicator",(.95,.30,.035),.12,.26),
    }

def zone(key,label=None,view=None,seed=None,outward=None,**extras):
    info=ZONES.setdefault(key,{"id":key,"label":label or key.replace("-"," ").capitalize(),"view":view or "SIDE"})
    if label is not None: info["label"]=label
    if view is not None: info["view"]=view
    if seed is not None: info["_seed"]=Vector(seed)
    if outward is not None: info["_outward"]=Vector(outward).normalized()
    info.update(extras); return key

def tag(obj,key,mat):
    zone(key)
    obj["damageZoneId"],obj["modelId"],obj["assetRevision"]=key,MODEL_ID,1
    obj.data.materials.append(MATERIALS[mat]); return obj

def apply_modifier(obj,mod):
    bpy.context.view_layer.objects.active=obj
    bpy.ops.object.modifier_apply(modifier=mod.name)

def bevel(obj,width=.025,segments=2):
    if width:
        mod=obj.modifiers.new("Rounded manufactured edges","BEVEL")
        mod.width,mod.segments,mod.limit_method=width,segments,"ANGLE"
        mod.harden_normals=True; apply_modifier(obj,mod)
    return obj

def mesh(name,verts,faces,key,mat,smooth=False):
    data=bpy.data.meshes.new(name+"_mesh"); data.from_pydata(verts,[],faces); data.update()
    bm=bmesh.new(); bm.from_mesh(data); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(data); bm.free()
    obj=bpy.data.objects.new(name,data); bpy.context.collection.objects.link(obj)
    for face in data.polygons: face.use_smooth=smooth
    return tag(obj,key,mat)

def box(name,loc,dims,key,mat,radius=.025,rot=None):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc); obj=bpy.context.object
    obj.name,obj.dimensions=name,dims
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    if rot: obj.rotation_euler=rot
    tag(obj,key,mat); return bevel(obj,min(radius,min(dims)*.42),3)

def cylinder(name,a,b,radius,key,mat,vertices=24):
    a,b=Vector(a),Vector(b)
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices,radius=radius,depth=(b-a).length,location=(a+b)/2)
    obj=bpy.context.object; obj.name=name; obj.rotation_mode="QUATERNION"
    obj.rotation_quaternion=(b-a).to_track_quat("Z","Y"); tag(obj,key,mat)
    for poly in obj.data.polygons: poly.use_smooth=len(poly.vertices)==4
    return obj

def ellipsoid(name,loc,scale,key,mat,segments=24,rings=12):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments,ring_count=rings,radius=1,location=loc)
    obj=bpy.context.object; obj.name,obj.scale=name,scale; tag(obj,key,mat)
    for poly in obj.data.polygons: poly.use_smooth=True
    return obj

def plate(name,center,width,height,depth,key,mat,axis="X",radius=.06):
    """Closed rounded prism whose thin depth does not clamp corner radius."""
    radius=min(radius,width/2,height/2); profile=[]
    for cx,cy,angle in [(width/2-radius,height/2-radius,0),(-width/2+radius,height/2-radius,90),
                        (-width/2+radius,-height/2+radius,180),(width/2-radius,-height/2+radius,270)]:
        for j in range(5):
            theta=math.radians(angle+j*22.5)
            profile.append((cx+radius*math.cos(theta),cy+radius*math.sin(theta)))
    def point(u,v,d):
        local=(d,u,v) if axis=="X" else ((u,d,v) if axis=="Y" else (u,v,d))
        return tuple(Vector(center)+Vector(local))
    n=len(profile); verts=[point(u,v,d) for d in (-depth/2,depth/2) for u,v in profile]
    faces=[tuple(reversed(range(n))),tuple(range(n,2*n))]
    faces += [(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)]
    return mesh(name,verts,faces,key,mat)

def polygon_plate(name,verts,key,mat,thickness=.015):
    obj=mesh(name,verts,[tuple(range(len(verts)))],key,mat)
    mod=obj.modifiers.new("Solid exterior glazing","SOLIDIFY"); mod.thickness=thickness
    apply_modifier(obj,mod); return obj

def loft(name,sections,key,mat,edge=.04):
    """Swept body sections: longitudinal y, half-width, bottom, shoulder, top."""
    verts=[]
    for y,w,bottom,shoulder,top in sections:
        chamfer=min(.16,(top-shoulder)*.8)
        verts += [(-w*.90,y,bottom),(-w,y,bottom+.10),(-w,y,shoulder),(-w+chamfer,y,top),
                  (w-chamfer,y,top),(w,y,shoulder),(w,y,bottom+.10),(w*.90,y,bottom)]
    faces=[tuple(reversed(range(8)))]
    for k in range(len(sections)-1):
        faces += [(k*8+i,k*8+(i+1)%8,(k+1)*8+(i+1)%8,(k+1)*8+i) for i in range(8)]
    faces.append(tuple(range((len(sections)-1)*8,len(sections)*8)))
    return bevel(mesh(name,verts,faces,key,mat),edge,3)

def elliptical_loft(name,sections,key,mat,count=24):
    verts=[]
    for y,w,centerz,h in sections:
        for j in range(count):
            a=2*math.pi*j/count; verts.append((w*math.cos(a),y,centerz+h*math.sin(a)))
    faces=[tuple(reversed(range(count)))]
    for k in range(len(sections)-1):
        faces += [(k*count+j,k*count+(j+1)%count,(k+1)*count+(j+1)%count,(k+1)*count+j) for j in range(count)]
    faces.append(tuple(range((len(sections)-1)*count,len(sections)*count)))
    return mesh(name,verts,faces,key,mat,True)

def arch(name,y,z,radius,width,key,mat,start=-1.12,end=1.12):
    verts=[]; count=20
    for x in (-width/2,width/2):
        for r in (radius,radius+.025):
            for j in range(count+1):
                a=start+(end-start)*j/count; verts.append((x,y+r*math.sin(a),z+r*math.cos(a)))
    n=count+1; faces=[]
    for row in range(4):
        for j in range(count):
            nr=[1,3,0,2][row]; faces.append((row*n+j,row*n+j+1,nr*n+j+1,nr*n+j))
    faces += [(0,n,3*n,2*n),(n-1,2*n-1,4*n-1,3*n-1)]
    return mesh(name,verts,faces,key,mat,True)

def wheel(name,x,y,radius,width,key,bike=False,axle="front"):
    z=radius
    zone(key,name,seed=(x+(width*.65 if x>=0 else -width*.65),y,z),
         outward=(1 if x>=0 else -1,0,0),componentRole="wheel",axle=axle)
    profile=[(-.50,.70),(-.57,.82),(-.54,.93),(-.36,.99),(0,1),(.36,.99),(.54,.93),(.57,.82),(.50,.70),(.25,.68),(-.25,.68)]
    n=48
    verts=[(x+ax*width,y+radius*r*math.sin(2*math.pi*j/n),z+radius*r*math.cos(2*math.pi*j/n))
           for ax,r in profile for j in range(n)]
    faces=[(i*n+j,i*n+(j+1)%n,((i+1)%len(profile))*n+(j+1)%n,((i+1)%len(profile))*n+j)
           for i in range(len(profile)) for j in range(n)]
    mesh(name+" tyre",verts,faces,key,"rubber",True)
    cylinder(name+" inner wheel",(x-width*.38,y,z),(x+width*.38,y,z),radius*.69,key,"dark",32)
    sides=(-1,1) if bike else ((1,) if x>0 else (-1,))
    for side in sides:
        fx=x+side*width*.40
        cylinder(name+" hub",(fx,y,z),(fx+side*.016,y,z),radius*.21,key,"metal",24)
        spokes=6 if bike else 5
        for j in range(spokes):
            a=2*math.pi*j/spokes
            cylinder(name+" spoke",(fx,y+radius*.16*math.sin(a),z+radius*.16*math.cos(a)),
                     (fx,y+radius*.62*math.sin(a+.16),z+radius*.62*math.cos(a+.16)),
                     radius*(.045 if bike else .064),key,"metal",8)
        for j in range(5):
            a=j*2*math.pi/5
            cylinder(name+" hub bolt",(fx+side*.017,y+.045*math.sin(a),z+.045*math.cos(a)),
                     (fx+side*.024,y+.045*math.sin(a),z+.045*math.cos(a)),.009,key,"dark",8)
    if bike:
        fx=x-width*.49
        cylinder(name+" brake disc",(fx,y,z),(fx-.012,y,z),radius*.48,key,"metal",40)
        cylinder(name+" disc centre",(fx-.014,y,z),(fx-.018,y,z),radius*.23,key,"dark",32)

def wheel_cut(body,y,radius,width):
    bpy.ops.mesh.primitive_cylinder_add(vertices=48,radius=radius,depth=width+1,
        location=(0,y,radius*.86),rotation=(0,math.pi/2,0))
    cutter=bpy.context.object
    mod=body.modifiers.new("Solid wheel arch opening","BOOLEAN")
    mod.operation,mod.solver,mod.object="DIFFERENCE","EXACT",cutter
    apply_modifier(body,mod); bpy.data.objects.remove(cutter,do_unlink=True)

def partition_body(obj,classifier):
    groups=defaultdict(list)
    for poly in obj.data.polygons: groups[classifier(poly.center)].append(poly)
    for key,polys in groups.items():
        zone(key); vertices,mapping,faces=[],{},[]
        for poly in polys:
            face=[]
            for old in poly.vertices:
                if old not in mapping:
                    mapping[old]=len(vertices); vertices.append(tuple(obj.matrix_world@obj.data.vertices[old].co))
                face.append(mapping[old])
            faces.append(face)
        mat=next(k for k,v in MATERIALS.items() if v==obj.data.materials[0])
        mesh(obj.name+" "+key,vertices,faces,key,mat)
    bpy.data.objects.remove(obj,do_unlink=True)

def bike():
    for key,label,view,seed,normal in [
        ("tank","Fuel tank","TOP",(-.21,-.18,1.10),(-1,0,.4)),
        ("seat","Seat and pillion","TOP",(0,.48,1.08),(0,0,1)),
        ("engine","Engine and casings","SIDE",(-.23,.02,.59),(-1,0,0)),
        ("frame","Main frame","SIDE",(-.17,.13,.88),(-1,0,0)),
        ("front-forks","Front forks","FRONT",(-.15,-.65,.68),(-1,-.2,0)),
        ("handlebars","Handlebars and controls","TOP",(.32,-.48,1.23),(0,0,1)),
        ("left-mirror","Left mirror","FRONT",(-.43,-.47,1.43),(0,-1,0)),
        ("right-mirror","Right mirror","FRONT",(.43,-.47,1.43),(0,-1,0)),
        ("headlamp","Headlamp and indicators","FRONT",(0,-.70,1.04),(0,-1,0)),
        ("tail","Tail bodywork and rear light","REAR",(0,.94,.97),(0,1,0)),
        ("exhaust","Exhaust and silencer","SIDE",(.26,.51,.48),(1,0,0)),
        ("swingarm","Rear swingarm","SIDE",(-.15,.52,.35),(-1,0,0)),
        ("front-fender","Front mudguard","TOP",(0,-.78,.70),(0,0,1)),
        ("rear-fender","Rear mudguard","REAR",(0,.87,.68),(0,.4,1)),
    ]: zone(key,label,view,seed,normal)
    wheel("Front wheel and brake",0,-.78,.32,.12,"front-wheel",True,"front")
    wheel("Rear wheel and brake",0,.78,.32,.16,"rear-wheel",True,"rear")
    elliptical_loft("Sculpted fuel tank",[(-.52,.105,.96,.075),(-.39,.21,1.035,.14),
        (-.14,.265,1.075,.175),(.10,.24,1.025,.14),(.27,.13,.96,.07)],"tank","silver")
    cylinder("Tank filler surround",(0,-.13,1.237),(0,-.13,1.255),.052,"tank","dark",24)
    cylinder("Tank filler cap",(0,-.13,1.255),(0,-.13,1.26),.038,"tank","metal",24)
    elliptical_loft("Shaped saddle",[(.18,.125,1.005,.035),(.36,.18,1.01,.047),
        (.58,.19,1.06,.052),(.82,.16,1.085,.055),(.98,.095,1.06,.035)],"seat","seat")
    elliptical_loft("Silver rear cowl",[(.50,.18,.965,.07),(.77,.19,1,.07),(1.02,.105,.98,.045)],"tail","silver")
    plate("Rear lamp",(0,1.015,.972),.19,.063,.03,"tail","red","Y",.02)
    box("Rear plate bracket",(0,1.045,.80),(.16,.035,.17),"tail","dark",.012,(-.23,0,0))
    cylinder("Rear plate support",(0,.955,.945),(0,1.062,.876),.018,"tail","dark",12)
    for side in (-1,1):
        x=side*.145
        for a,b in [((x,-.42,1.02),(x,-.34,.45)),((x,-.34,.45),(x,.32,.39)),
                    ((x,.32,.39),(x,.62,.96)),((x,.62,.96),(x,-.42,1.02)),((x,.32,.39),(x,.28,.91))]:
            cylinder("Tubular frame",a,b,.026,"frame","dark",12)
        cylinder("Swingarm rail",(side*.13,.23,.40),(side*.13,.78,.32),.036,"swingarm","dark",12)
        cylinder("Rear spring damper",(side*.14,.50,.48),(side*.14,.57,.91),.04,"swingarm","metal",12)
        cylinder("Lower fork",(x,-.78,.32),(x,-.60,.81),.038,"front-forks","metal",16)
        cylinder("Upper fork",(x,-.60,.81),(x,-.47,1.17),.028,"front-forks","dark",16)
        cylinder("Handlebar rise",(side*.09,-.47,1.15),(side*.22,-.49,1.24),.018,"handlebars","metal",12)
        cylinder("Handlebar grip",(side*.22,-.49,1.24),(side*.40,-.44,1.25),.025,"handlebars","rubber",16)
        cylinder("Control lever",(side*.28,-.51,1.25),(side*.43,-.50,1.22),.010,"handlebars","metal",10)
        key="left-mirror" if side<0 else "right-mirror"
        cylinder("Mirror stem",(side*.30,-.46,1.27),(side*.43,-.45,1.43),.012,key,"metal",12)
        ellipsoid("Mirror housing",(side*.43,-.45,1.43),(.105,.040,.063),key,"dark")
        ellipsoid("Mirror glass",(side*.43,-.415,1.43),(.087,.009,.048),key,"metal",20,10)
        cylinder("Footpeg",(side*.14,.32,.43),(side*.29,.32,.43),.018,"frame","metal",12)
        ellipsoid("Front amber indicator",(side*.23,-.66,1.03),(.043,.025,.022),"headlamp","amber",16,8)
    box("Engine lower casing",(0,.02,.53),(.42,.43,.27),"engine","dark",.085)
    for side in (-1,1):
        cylinder("Engine round cover",(side*.19,.10,.53),(side*.245,.10,.53),.115,"engine","metal",32)
    for y,tilt in [(-.15,-.25),(.10,.22)]:
        box("Cylinder head",(0,y,.76),(.34,.20,.23),"engine","dark",.035,(tilt,0,0))
        for j in range(6):
            box("Cooling fin",(0,y,.67+j*.032),(.385,.225,.012),"engine","metal",.004,(tilt,0,0))
    cylinder("Headlamp shell",(0,-.56,1.06),(0,-.71,1.06),.13,"headlamp","dark",40)
    cylinder("Headlamp bezel",(0,-.71,1.06),(0,-.727,1.06),.126,"headlamp","metal",40)
    cylinder("Headlamp lens",(0,-.727,1.06),(0,-.732,1.06),.108,"headlamp","white",40)
    box("Instrument cluster",(0,-.43,1.22),(.17,.13,.055),"handlebars","dark",.02,(-.18,0,0))
    for a,b in [((.15,-.22,.69),(.24,-.36,.43)),((.24,-.36,.43),(.27,.25,.37))]:
        cylinder("Exhaust header",a,b,.028,"exhaust","metal",16)
    cylinder("Silencer",(.27,.20,.40),(.27,.86,.52),.068,"exhaust","metal",24)
    cylinder("Exhaust dark outlet",(.27,.86,.52),(.27,.89,.526),.047,"exhaust","dark",24)
    arch("Formed front mudguard",-.78,.32,.362,.18,"front-fender","silver")
    arch("Rear tyre hugger",.78,.32,.371,.20,"rear-fender","dark",-.4,1.35)

def mirrors(front_y,z,halfwidth):
    for side,label in [(-1,"left"),(1,"right")]:
        key=zone(label+"-mirror",label.capitalize()+" cab mirror","SIDE",
            (side*(halfwidth+.20),front_y,z),(side,0,0))
        cylinder(label+" mirror arm",(side*halfwidth,front_y+.08,z-.10),
            (side*(halfwidth+.19),front_y,z),.025,key,"dark",16)
        plate(label+" mirror housing",(side*(halfwidth+.20),front_y,z),
            .25,.32,.12,key,"dark",radius=.06)
        plate(label+" mirror glass",(side*(halfwidth+.265),front_y+.018,z),
            .19,.25,.014,key,"glass",radius=.035)

def front_lamps(y,halfwidth,z,bumper_z):
    zone("front-bumper","Front bumper and grille","FRONT",(0,y,bumper_z),(0,-1,0))
    zone("bonnet","Bonnet and front upper body","FRONT",(0,y,z+.20),(0,-.5,.5))
    plate("Rounded lower bumper",(0,y,bumper_z),halfwidth*1.92,.26,.14,
        "front-bumper","dark","Y",.09)
    plate("Inset cooling grille",(0,y-.08,bumper_z+.18),halfwidth*1.13,.25,.035,
        "front-bumper","dark","Y",.035)
    for j in range(3):
        box("Grille blade",(0,y-.105,bumper_z+.11+j*.065),(halfwidth*.98,.018,.014),
            "front-bumper","metal",.005)
    key=zone("headlights","Headlights and front indicators","FRONT",
        (halfwidth*.72,y-.06,z),(0,-1,0))
    for side in (-1,1):
        plate("Headlamp surround",(side*halfwidth*.70,y-.005,z),.41,.18,.06,key,"dark","Y",.055)
        plate("Frosted headlamp lens",(side*halfwidth*.70,y-.043,z+.008),.345,.135,.025,key,"white","Y",.04)
        plate("Front indicator",(side*halfwidth*.88,y-.061,z+.005),.055,.105,.017,key,"amber","Y",.015)

def van():
    for key,label,view,seed,normal in [
        ("roof","High roof and rooflight","TOP",(0,.4,2.66),(0,0,1)),
        ("left-side-panel","Left conversion body","SIDE",(-1.02,.3,1.15),(-1,0,0)),
        ("right-side-panel","Right conversion body","SIDE",(1.02,2,1.20),(1,0,0)),
        ("left-front-door","Left cab door","SIDE",(-1.035,-1.65,1),(-1,0,0)),
        ("right-front-door","Right cab door","SIDE",(1.035,-1.65,1),(1,0,0)),
        ("sliding-door","Sliding habitation door","SIDE",(1.045,.1,1.15),(1,0,0)),
        ("windscreen","Windscreen and wipers","FRONT",(0,-2,1.86),(0,-.8,.4)),
        ("left-windows","Left conversion windows","SIDE",(-1.04,.6,1.92),(-1,0,0)),
        ("right-windows","Right conversion windows","SIDE",(1.04,.3,1.91),(1,0,0)),
        ("rear-left-door","Left rear loading door","REAR",(-.48,2.78,1.1),(0,1,0)),
        ("rear-right-door","Right rear loading door","REAR",(.48,2.78,1.1),(0,1,0)),
        ("rear-panel","Rear pillars and lamps","REAR",(.94,2.78,1.36),(0,1,0)),
        ("rear-bumper","Rear bumper","REAR",(0,2.78,.52),(0,1,0)),
    ]: zone(key,label,view,seed,normal)
    body=loft("Continuous high-roof van shell",[
        (-2.73,.88,.46,1.07,1.20),(-2.55,.99,.45,1.24,1.36),
        (-2.18,1.02,.44,1.40,1.53),(-1.57,1.02,.44,2.30,2.58),
        (-1.03,1.02,.44,2.43,2.66),(1.95,1.02,.44,2.43,2.66),
        (2.64,1,.46,2.39,2.61),(2.76,.94,.48,2.31,2.51)],"left-side-panel","silver",.045)
    for y in (-1.73,1.77): wheel_cut(body,y,.43,2.04)
    def body_zone(p):
        if p.z>2.33: return "roof"
        if p.y<-2.35: return "front-bumper" if p.z<.83 else "bonnet"
        if p.y>2.63: return "rear-panel"
        return "left-side-panel" if p.x<0 else "right-side-panel"
    partition_body(body,body_zone)
    for side,label in [(-1,"left"),(1,"right")]:
        for y,axle in [(-1.73,"front"),(1.77,"rear")]:
            wheel(label.capitalize()+" "+axle+" wheel",side*.955,y,.37,.23,
                label+"-"+axle+"-wheel",axle=axle)
        key=label+"-front-door"
        plate(label+" cab door skin",(side*1.023,-1.61,1.03),1.03,.91,.022,key,"silver",radius=.075)
        box(label+" cab door handle",(side*1.049,-1.22,1.40),(.032,.19,.045),key,"dark",.014)
        polygon_plate(label+" cab glazing",[(side*1.027,-2.15,1.47),(side*1.027,-1.56,2.22),
            (side*1.027,-1.12,2.23),(side*1.027,-1.12,1.47)],key,"glass")
        for y,length in [(.08,1.30),(1.62,1.20)]:
            plate(label+" conversion window frame",(side*1.031,y,1.91),length,.64,.028,
                label+"-windows","dark",radius=.09)
            plate(label+" conversion glazing",(side*1.05,y,1.91),length-.09,.55,.012,
                label+"-windows","glass",radius=.065)
        for start,end in [(-.98,1.29),(2.25,2.50)]:
            box(label+" lower body moulding",(side*1.036,(start+end)/2,.66),
                (.035,end-start,.095),label+"-side-panel","dark",.025)
    plate("Sliding door outline",(1.035,.07,1.15),1.60,1.11,.018,"sliding-door","silver",radius=.06)
    box("Sliding door handle",(1.063,.74,1.46),(.035,.23,.045),"sliding-door","dark",.014)
    box("Sliding door rail",(1.041,.62,2.31),(.028,2.72,.032),"sliding-door","metal",.012)
    polygon_plate("Broad sloping windscreen",[(-.84,-2.174,1.58),(.84,-2.174,1.58),
        (.79,-1.659,2.47),(-.79,-1.659,2.47)],"windscreen","glass")
    for side in (-1,1):
        cylinder("Windscreen wiper",(side*.49,-2.19,1.62),(side*.12,-2.01,1.88),
            .01,"windscreen","dark",10)
    front_lamps(-2.725,.94,1.09,.53); mirrors(-1.98,1.61,1.035)
    for side,label in [(-1,"left"),(1,"right")]:
        key="rear-"+label+"-door"
        plate(label+" rear door skin",(side*.462,2.778,1.51),.87,1.78,.035,key,"silver","Y",.085)
        plate(label+" rear door glass",(side*.462,2.803,2.04),.65,.50,.018,key,"glass","Y",.055)
        box(label+" rear door handle",(side*.12,2.809,1.31),(.055,.035,.18),key,"dark",.012)
        for z in (.94,2.12):
            box(label+" rear hinge",(side*.885,2.805,z),(.055,.035,.10),key,"metal",.01)
        plate(label+" rear lamp",(side*.948,2.782,1.43),.115,.65,.045,"rear-panel","red","Y",.045)
        plate(label+" rear reversing lens",(side*.948,2.808,1.46),.085,.11,.012,
            "rear-panel","white","Y",.02)
    plate("Rear loading bumper",(0,2.80,.53),1.99,.22,.16,"rear-bumper","dark","Y",.06)
    plate("Rooflight frame",(0,.4,2.676),.78,.95,.06,"roof","dark","Z",.09)
    plate("Rooflight glazing",(0,.4,2.712),.65,.81,.018,"roof","glass","Z",.06)

def motorhome():
    for key,label,view,seed,normal in [
        ("habitation-roof","Habitation roof and rooflights","TOP",(0,.8,3.09),(0,0,1)),
        ("overcab","Overcab sleeping section","FRONT",(0,-2.25,2.85),(0,-.6,.4)),
        ("cab-body","Cab body","FRONT",(0,-3.05,1.24),(0,-1,.2)),
        ("left-cab-door","Left cab door","SIDE",(-.99,-2.10,1),(-1,0,0)),
        ("right-cab-door","Right cab door","SIDE",(.99,-2.10,1),(1,0,0)),
        ("windscreen","Cab glazing and wipers","FRONT",(0,-2.70,1.73),(0,-.8,.4)),
        ("left-habitation-panel","Left habitation body","SIDE",(-1.155,.5,1.3),(-1,0,0)),
        ("right-habitation-panel","Right habitation body","SIDE",(1.155,1.85,1.3),(1,0,0)),
        ("habitation-door","Habitation door and step","SIDE",(1.185,-.45,1.35),(1,0,0)),
        ("left-habitation-windows","Left habitation windows","SIDE",(-1.18,.2,2.10),(-1,0,0)),
        ("right-habitation-windows","Right habitation windows","SIDE",(1.18,1.4,2.10),(1,0,0)),
        ("service-hatches","Storage and service hatches","SIDE",(1.18,2.18,1.0),(1,0,0)),
        ("awning","Retracted awning housing","SIDE",(1.19,.55,2.87),(1,0,0)),
        ("rear-panel","Rear habitation body and lamps","REAR",(0,3.14,1.3),(0,1,0)),
        ("rear-window","Rear habitation window","REAR",(0,3.16,2.2),(0,1,0)),
        ("rear-bumper","Rear bumper","REAR",(0,3.18,.65),(0,1,0)),
    ]: zone(key,label,view,seed,normal)
    cab=loft("Independent low cab",[
        (-3.30,.86,.45,1.04,1.16),(-3.12,.96,.44,1.23,1.36),
        (-2.79,.99,.44,1.39,1.50),(-2.20,.99,.44,1.99,2.16),
        (-1.57,.99,.46,2.02,2.20),(-1.30,.98,.48,2.0,2.18)],"cab-body","silver",.05)
    wheel_cut(cab,-2.49,.45,2.1)
    partition_body(cab,lambda p:"front-bumper" if p.y<-3.05 and p.z<.8 else
        ("bonnet" if p.y<-2.79 else "cab-body"))
    habitation=loft("Wide habitation shell",[
        (-1.57,1.10,.55,2.88,3.06),(-1.36,1.15,.55,2.92,3.10),
        (2.91,1.15,.55,2.92,3.10),(3.12,1.08,.59,2.86,3.02)],
        "left-habitation-panel","pearl",.04)
    wheel_cut(habitation,1.93,.47,2.4)
    overcab=loft("Shaped overcab sleeping pod",[
        (-2.48,.90,2.14,2.58,2.78),(-2.34,1.07,2.11,2.85,3.01),
        (-2.05,1.14,2.14,2.94,3.10),(-1.38,1.15,2.20,2.94,3.10),
        (-.88,1.15,2.30,2.94,3.10)],"overcab","pearl",.065)
    # A single closed envelope prevents coincident roof/side faces where the
    # sleeping pod merges into the habitation shell.
    union=habitation.modifiers.new("Continuous overcab habitation envelope","BOOLEAN")
    union.operation,union.solver,union.object="UNION","EXACT",overcab
    apply_modifier(habitation,union); bpy.data.objects.remove(overcab,do_unlink=True)
    def habitation_zone(p):
        if p.y<-1.40: return "overcab"
        if p.z>2.90: return "habitation-roof"
        if p.y>2.94: return "rear-panel"
        return "left-habitation-panel" if p.x<0 else "right-habitation-panel"
    partition_body(habitation,habitation_zone)
    for side,label in [(-1,"left"),(1,"right")]:
        for x,y,r,axle in [(.94,-2.49,.39,"front"),(1.08,1.93,.40,"rear")]:
            wheel(label.capitalize()+" "+axle+" wheel",side*x,y,r,.25,
                label+"-"+axle+"-wheel",axle=axle)
        key=label+"-cab-door"
        plate(label+" cab door",(side*.997,-2.03,1.02),1.04,.88,.025,key,"silver",radius=.065)
        box(label+" cab handle",(side*1.025,-1.66,1.37),(.035,.19,.05),key,"dark",.015)
        polygon_plate(label+" cab side glass",[(side*1.002,-2.72,1.45),(side*1.002,-2.18,2.01),
            (side*1.002,-1.55,2.03),(side*1.002,-1.55,1.45)],"windscreen","glass")
        for y,length in ([(-.28,1.12),(1.78,1.18)] if side<0 else [(1.78,1.18)]):
            key=label+"-habitation-windows"
            plate(label+" habitation window frame",(side*1.163,y,2.12),length,.68,.035,key,"dark",radius=.105)
            plate(label+" habitation glazing",(side*1.185,y,2.12),length-.10,.57,.014,key,"glass",radius=.08)
        key=label+"-habitation-panel"
        for start,end in [(-1.455,1.40),(2.46,2.995)]:
            plate(label+" lower protector",(side*1.163,(start+end)/2,.73),
                end-start,.19,.035,key,"silver",radius=.04)
        plate(label+" quiet body moulding",(side*1.17,.80,1.56),4.35,.055,.012,key,"dark",radius=.025)
    polygon_plate("Cab windscreen",[(-.81,-2.80,1.54),(.81,-2.80,1.54),
        (.79,-2.26,2.14),(-.79,-2.26,2.14)],"windscreen","glass")
    for side in (-1,1):
        cylinder("Cab wiper",(side*.48,-2.82,1.58),(side*.12,-2.63,1.79),
            .01,"windscreen","dark",10)
    front_lamps(-3.285,.93,1.065,.54); mirrors(-2.57,1.62,1.005)
    plate("Overcab window seal",(0,-2.505,2.55),.98,.28,.035,"overcab","dark","Y",.075)
    plate("Overcab window glazing",(0,-2.533,2.55),.86,.19,.014,"overcab","glass","Y",.05)
    plate("Habitation door seal",(1.17,-.52,1.56),.75,1.91,.045,"habitation-door","dark",radius=.10)
    plate("Habitation door skin",(1.198,-.52,1.56),.68,1.83,.03,"habitation-door","pearl",radius=.08)
    plate("Habitation door glass",(1.22,-.52,2.02),.43,.55,.018,"habitation-door","glass",radius=.06)
    box("Habitation door handle",(1.236,-.25,1.48),(.045,.06,.19),"habitation-door","dark",.02)
    box("Entry step",(1.245,-.52,.45),(.34,.78,.08),"habitation-door","dark",.025)
    for side,y,width,height in [(1,2.20,.91,.66),(-1,.18,.80,.50),(-1,2.28,.64,.65)]:
        plate("Service hatch seal",(side*1.175,y,1.22),width,height,.028,"service-hatches","dark",radius=.065)
        plate("Service hatch lid",(side*1.197,y,1.22),width-.055,height-.055,.018,"service-hatches","pearl",radius=.045)
        cylinder("Service latch",(side*1.211,y+.28*width,1.22),(side*1.223,y+.28*width,1.22),
            .018,"service-hatches","metal",12)
    plate("Awning cassette",(1.172,.60,2.855),4.4,.16,.14,"awning","silver",radius=.07)
    plate("Rear window seal",(0,3.132,2.19),1.43,.69,.045,"rear-window","dark","Y",.09)
    plate("Rear window glass",(0,3.162,2.19),1.30,.56,.018,"rear-window","glass","Y",.065)
    plate("Rear bumper",(0,3.15,.65),2.13,.25,.18,"rear-bumper","silver","Y",.07)
    for side in (-1,1):
        plate("Rear lamp",(side*.968,3.156,1.02),.18,.51,.055,"rear-panel","red","Y",.055)
        plate("Reversing lens",(side*.968,3.19,1.04),.12,.10,.014,"rear-panel","white","Y",.02)
    for y in (.20,2.02):
        plate("Rooflight surround",(0,y,3.126),.83,.88,.09,"habitation-roof","pearl","Z",.10)
        plate("Rooflight glazing",(0,y,3.18),.68,.73,.025,"habitation-roof","glass","Z",.075)

BUILDERS={"motorcycle-v1":bike,"campervan-v1":van,"motorhome-v1":motorhome}

def mesh_objects():
    return [o for o in bpy.context.scene.objects if o.type=="MESH"]

def world_bounds(objects=None):
    points=[o.matrix_world@v.co for o in (objects or mesh_objects()) for v in o.data.vertices]
    return Vector(tuple(min(v[i] for v in points) for i in range(3))),Vector(tuple(max(v[i] for v in points) for i in range(3)))

def standardize():
    bpy.context.view_layer.update(); low,high=world_bounds()
    offset=Vector((-(low.x+high.x)/2,-(low.y+high.y)/2,-low.z))
    for obj in mesh_objects(): obj.location += offset
    for info in ZONES.values():
        if "_seed" in info: info["_seed"] += offset
    bpy.context.view_layer.update(); groups=defaultdict(list)
    for obj in mesh_objects(): groups[obj["damageZoneId"]].append(obj)
    for key,objects in groups.items():
        bpy.ops.object.select_all(action="DESELECT")
        for obj in objects: obj.select_set(True)
        bpy.context.view_layer.objects.active=objects[0]
        if len(objects)>1: bpy.ops.object.join()
        obj=bpy.context.object
        obj.name="CM_"+MODEL_ID.replace("-","_")+"__"+key.replace("-","_")
        obj["damageZoneId"],obj["modelId"],obj["assetRevision"]=key,MODEL_ID,1
        for extra in ("componentRole","axle"):
            if extra in ZONES[key]: obj[extra]=ZONES[key][extra]
        bpy.ops.object.transform_apply(location=False,rotation=True,scale=True)
    bpy.context.view_layer.update()
    root=bpy.data.objects.new("CM_"+MODEL_ID.replace("-","_")+"__ROOT",None)
    bpy.context.collection.objects.link(root)
    root["modelId"],root["assetRevision"],root["damageSchemaVersion"]=MODEL_ID,1,2
    root["coordinateSystem"],root["provenance"]=COORDINATES,PROVENANCE
    for obj in mesh_objects(): obj.parent=root
    low,high=world_bounds()
    for name,loc in [("CM_FRONT",(0,-(high.y-low.y)*.70,0)),("CM_RIGHT",((high.x-low.x)*.70,0,0)),("CM_UP",(0,0,(high.z-low.z)*1.12))]:
        obj=bpy.data.objects.new(name,None); bpy.context.collection.objects.link(obj)
        obj.parent,obj.location=root,loc; obj["orientationMarker"]=True

def gltf_vector(v):
    return [round(float(v.x),7),round(float(v.z),7),round(float(-v.y),7)]

def panel_manifest():
    low,high=world_bounds()
    gl_low,gl_high=Vector((low.x,low.z,-high.y)),Vector((high.x,high.z,-low.y))
    deps=bpy.context.evaluated_depsgraph_get(); diagonal=(high-low).length
    panels,probes=[],[]; groups=defaultdict(list)
    for obj in mesh_objects(): groups[obj["damageZoneId"]].append(obj)
    for key,objects in sorted(groups.items()):
        info=ZONES[key]; seed=info.get("_seed")
        if seed is None:
            a,b=world_bounds(objects); seed=(a+b)/2
        desired=info.get("_outward",Vector((1 if seed.x>=0 else -1,0,0)))
        candidates=[]
        for obj in objects:
            obj.data.calc_loop_triangles(); normal_matrix=obj.matrix_world.to_3x3().inverted().transposed()
            for tri in obj.data.loop_triangles:
                a,b,c=[obj.matrix_world@obj.data.vertices[i].co for i in tri.vertices]
                normal=normal_matrix@tri.normal
                if normal.length<.5: continue
                normal.normalize(); dot=normal.dot(desired)
                if dot<.18: continue
                center=(a+b+c)/3
                candidates.append(((center-seed).length+(1-dot)*.45,center,normal))
        picked=None
        for _,center,normal in sorted(candidates,key=lambda item:item[0]):
            origin=center+normal*(diagonal+1)
            hit,location,hit_normal,face,obj,matrix=bpy.context.scene.ray_cast(deps,origin,-normal,distance=diagonal+1.1)
            if hit and obj.get("damageZoneId")==key:
                picked=(location,normal,origin); break
        if picked is None: raise RuntimeError("No accessible anchor for "+MODEL_ID+"/"+key)
        anchor,normal,origin=picked; ga=Vector(gltf_vector(anchor))
        normalized=[max(0.0,min(1.0,(ga[i]-gl_low[i])/(gl_high[i]-gl_low[i]))) for i in range(3)]
        panel={k:v for k,v in info.items() if not k.startswith("_")}
        panel.update({"anchor":list(ga),"normalizedAnchor":dict(zip(("fx","fy","fz"),[round(float(x),7) for x in normalized])),
                      "surfaceNormal":gltf_vector(normal),"nodeNames":[obj.name for obj in objects]})
        panels.append(panel)
        probes.append({"id":key+"-surface","panelId":key,"origin":gltf_vector(origin),
                       "direction":gltf_vector(-normal),"maxDistance":round(diagonal+1.1,7)})
    return panels,probes,{"min":list(gl_low),"max":list(gl_high)}

def parse_glb(path):
    raw=path.read_bytes(); magic,version,total=struct.unpack_from("<4sII",raw,0)
    assert magic==b"glTF" and version==2 and total==len(raw)
    length,kind=struct.unpack_from("<II",raw,12); assert kind==0x4e4f534a
    return json.loads(raw[20:20+length].rstrip(b" \0"))

def canonicalize_triangle_order(path):
    """Stabilize exporter set iteration without altering geometry or winding."""
    raw=bytearray(path.read_bytes()); document=parse_glb(path)
    json_size=struct.unpack_from("<I",raw,12)[0]; binary_start=28+json_size
    indices={primitive["indices"] for item in document.get("meshes",[])
        for primitive in item["primitives"]}
    for index in sorted(indices):
        accessor=document["accessors"][index]
        view=document["bufferViews"][accessor["bufferView"]]
        code={5121:"B",5123:"H",5125:"I"}[accessor["componentType"]]
        count=accessor["count"]
        if accessor["type"]!="SCALAR" or count%3 or "byteStride" in view:
            raise RuntimeError("Unexpected indexed triangle buffer")
        start=binary_start+view.get("byteOffset",0)+accessor.get("byteOffset",0)
        values=struct.unpack_from("<"+str(count)+code,raw,start)
        triangles=[]
        for offset in range(0,count,3):
            a,b,c=values[offset:offset+3]
            triangles.append(min((a,b,c),(b,c,a),(c,a,b)))
        ordered=[value for triangle in sorted(triangles) for value in triangle]
        struct.pack_into("<"+str(count)+code,raw,start,*ordered)
    path.write_bytes(raw)

def export_model(model_id,out):
    reset(model_id); BUILDERS[model_id](); standardize()
    panels,probes,bounds=panel_manifest(); out.mkdir(parents=True,exist_ok=True)
    path=out/(model_id+".glb"); bpy.ops.object.select_all(action="SELECT")
    options=dict(filepath=str(path),export_format="GLB",use_selection=True,export_apply=True,
                 export_extras=True,export_yup=True,export_normals=True,export_materials="EXPORT",
                 export_cameras=False,export_lights=False,export_texcoords=False)
    bpy.ops.export_scene.gltf(**options)
    canonicalize_triangle_order(path)
    doc=parse_glb(path)
    triangles=sum(doc["accessors"][p["indices"]]["count"]//3 for e in doc.get("meshes",[]) for p in e["primitives"])
    result={"id":model_id,"file":path.name,"sha256":hashlib.sha256(path.read_bytes()).hexdigest(),
            "byteSize":path.stat().st_size,"bounds":bounds,"triangleCount":triangles,
            "meshCount":len(doc.get("meshes",[])),"materialCount":len(doc.get("materials",[])),
            "panels":panels,"rayProbes":probes}
    if result["byteSize"]>=1_000_000 or triangles>=30_000:
        raise RuntimeError("Model budget exceeded "+json.dumps({k:result[k] for k in ("id","byteSize","triangleCount")}))
    print("EXPORTED "+json.dumps({k:result[k] for k in ("id","byteSize","triangleCount","meshCount","sha256")}),flush=True)
    return result

def render_asset(path,evidence,views=None):
    """Render actual exported GLB after importing it into a fresh scene."""
    bpy.ops.object.select_all(action="SELECT"); bpy.ops.object.delete(use_global=False)
    bpy.ops.import_scene.gltf(filepath=str(path)); bpy.context.view_layer.update()
    low,high=world_bounds(); center=(low+high)/2; span=high-low
    scene=bpy.context.scene; scene.render.engine="CYCLES"
    scene.cycles.samples=48; scene.cycles.use_denoising=False
    scene.render.resolution_x,scene.render.resolution_y=1200,900
    scene.render.resolution_percentage=100; scene.render.image_settings.file_format="PNG"
    scene.render.film_transparent=False; scene.view_settings.view_transform="AgX"
    scene.view_settings.exposure=-.35
    scene.world.use_nodes=True; bg=scene.world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value=(.72,.78,.84,1); bg.inputs["Strength"].default_value=.38
    floor=material("Evidence studio floor",(.72,.76,.79),0,.75)
    bpy.ops.mesh.primitive_plane_add(size=max(span)*200,location=(0,0,low.z-.008))
    bpy.context.object.data.materials.append(floor)
    light_scale=max(span)/4
    for name,loc,energy,size in [("Key",(4,-5,7),1250,5),("Fill",(-5,-1,4),800,5),("Rim",(1,5,7),1450,4)]:
        data=bpy.data.lights.new(name,"AREA")
        data.energy,data.shape,data.size=energy*light_scale*light_scale*.65,"DISK",size*light_scale
        obj=bpy.data.objects.new(name,data); bpy.context.collection.objects.link(obj)
        obj.location=Vector(loc)*light_scale
        obj.rotation_euler=(center-obj.location).to_track_quat("-Z","Y").to_euler()
    data=bpy.data.cameras.new("Evidence camera"); camera=bpy.data.objects.new("Evidence camera",data)
    bpy.context.collection.objects.link(camera); scene.camera=camera; data.type="ORTHO"
    corners=[Vector((x,y,z)) for x in (low.x,high.x) for y in (low.y,high.y) for z in (low.z,high.z)]
    evidence.mkdir(parents=True,exist_ok=True)
    for view,direction in [("front-three-quarter",Vector((1.1,-1.6,.70))),("side",Vector((1,0,.08))),("rear-three-quarter",Vector((-1.1,1.6,.65)))]:
        if views is not None and view not in views: continue
        camera.location=center+direction.normalized()*max(span)*3
        camera.rotation_euler=(center-camera.location).to_track_quat("-Z","Y").to_euler(); bpy.context.view_layer.update()
        projected=[camera.matrix_world.inverted()@v for v in corners]
        xspan=max(v.x for v in projected)-min(v.x for v in projected)
        yspan=max(v.y for v in projected)-min(v.y for v in projected)
        data.ortho_scale=max(yspan*(4/3),xspan)*1.18
        scene.render.filepath=str(evidence/(path.stem+"__"+view+".png"))
        bpy.ops.render.render(write_still=True); print("RENDERED "+scene.render.filepath,flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--models",nargs="+",choices=BUILDERS,default=list(BUILDERS))
    parser.add_argument("--out",type=Path,default=REPO/"public/assets/3D/v2")
    parser.add_argument("--evidence",type=Path); parser.add_argument("--render-only",action="store_true")
    parser.add_argument("--views",nargs="+",choices=("front-three-quarter","side","rear-three-quarter"))
    args=parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    if not args.render_only:
        models=[export_model(model_id,args.out) for model_id in args.models]
        path=args.out/"manifest.json"; previous=json.loads(path.read_text()) if path.exists() else {}
        by_id={item["id"]:item for item in previous.get("models",[])}; by_id.update({item["id"]:item for item in models})
        manifest={"schemaVersion":2,"assetRevision":1,"coordinateSystem":COORDINATES,
                  "provenance":PROVENANCE,"models":[by_id[key] for key in sorted(by_id)]}
        path.write_text(json.dumps(manifest,indent=2)+"\n"); print("MANIFEST "+str(path),flush=True)
    if args.evidence:
        for model_id in args.models: render_asset(args.out/(model_id+".glb"),args.evidence,args.views)

def register_plugins():
    """Keep independently authored families separate while sharing one API."""
    for filename in ("reference_cars.py","reference_commercial.py"):
        path=Path(__file__).resolve().with_name(filename)
        if not path.exists(): continue
        spec=importlib.util.spec_from_file_location(path.stem,path)
        module=importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
        additions=module.get_builders(globals())
        duplicates=set(additions).intersection(BUILDERS)
        if duplicates: raise RuntimeError("Duplicate model IDs: "+", ".join(sorted(duplicates)))
        if not all(callable(builder) for builder in additions.values()):
            raise TypeError("Every model builder must be callable")
        BUILDERS.update(additions)

if __name__=="__main__":
    register_plugins()
    main()
