"""Original CarMazium caravan and commercial reference vehicle builders.

No third-party geometry or textures. Existing CarMazium project licensing applies.
The main generator calls get_builders(api), supplying shared authoring helpers.
"""

def partition_shell(source,classifier):
    """Preserve the winding of an outward-oriented closed shell per panel."""
    groups={}
    for face in source.data.polygons:
        groups.setdefault(classifier(face.center),[]).append(face)
    for key,source_faces in groups.items():
        vertices,faces,mapping=[],[],{}
        for face in source_faces:
            copied=[]
            for index in face.vertices:
                if index not in mapping:
                    mapping[index]=len(vertices)
                    vertices.append(tuple(source.matrix_world@source.data.vertices[index].co))
                copied.append(mapping[index])
            faces.append(copied)
        data=bpy.data.meshes.new(source.name+" "+key+"_mesh")
        data.from_pydata(vertices,[],faces); data.update()
        target=bpy.data.objects.new(source.name+" "+key,data)
        bpy.context.collection.objects.link(target)
        for face,original in zip(data.polygons,source_faces):
            face.use_smooth=original.use_smooth
        target["damageZoneId"]=key
        target["modelId"]=API["MODEL_ID"];target["assetRevision"]=1
        data.materials.append(source.data.materials[0]); zone(key)
    bpy.data.objects.remove(source,do_unlink=True)

def caravan():
    for key,label,view,seed,normal in [
        ("front-panel","Sloping caravan front","FRONT",(0,-2.45,1.03),(0,-1,0)),
        ("rear-panel","Rear caravan body and lamps","REAR",(0,2.45,1.05),(0,1,0)),
        ("roof","Caravan roof and rooflight","TOP",(0,.5,2.72),(0,0,1)),
        ("left-side","Left caravan body","SIDE",(-1.15,.8,1.15),(-1,0,0)),
        ("right-side","Right caravan body","SIDE",(1.15,1.5,1.15),(1,0,0)),
        ("front-window","Front living-room window","FRONT",(0,-2.49,1.67),(0,-1,0)),
        ("rear-window","Rear window","REAR",(0,2.48,1.83),(0,1,0)),
        ("left-windows","Left living-area windows","SIDE",(-1.18,-1,1.91),(-1,0,0)),
        ("right-window","Right living-area window","SIDE",(1.18,1.45,1.91),(1,0,0)),
        ("entry-door","Caravan entry door and step","SIDE",(1.19,-.55,1.32),(1,0,0)),
        ("service-hatch","Caravan service hatch","SIDE",(-1.19,1.28,1.10),(-1,0,0)),
        ("drawbar","A-frame drawbar and tow coupling","FRONT",(0,-3.35,.55),(0,0,1)),
        ("chassis","Caravan chassis and supports","SIDE",(-.88,0,.43),(-1,0,0)),
    ]: zone(key,label,view,seed,normal)
    body=loft("Original rounded touring caravan",[
        (-2.45,.93,.58,1.86,2.21),(-2.20,1.11,.52,2.18,2.55),
        (-1.75,1.15,.50,2.37,2.72),(1.88,1.15,.50,2.37,2.72),
        (2.30,1.10,.54,2.21,2.59),(2.45,1.02,.62,2.02,2.40)],
        "left-side","pearl",.045)
    wheel_cut(body,.35,.40,2.3)
    def body_zone(p):
        if p.z>2.40: return "roof"
        if p.y<-2.16: return "front-panel"
        if p.y>2.12: return "rear-panel"
        return "left-side" if p.x<0 else "right-side"
    partition_shell(body,body_zone)
    for side,label in [(-1,"left"),(1,"right")]:
        wheel(label.capitalize()+" caravan road wheel",side*1.06,.35,.34,.22,
            label+"-wheel",axle="rear")
        box(label+" chassis member",(side*.80,.0,.43),(.12,4.05,.16),"chassis","dark",.025)
        for start,end in [(-2.10,-.13),(.83,2.15)]:
            plate(label+" lower body moulding",(side*1.16,(start+end)/2,.62),
                end-start,.10,.035,label+"-side","silver",radius=.035)
    for x in (-.83,.83):
        cylinder("A-frame drawbar rail",(x,-1.97,.55),(0,-3.55,.50),.055,"drawbar","metal",16)
    box("Tow overrun brake housing",(0,-3.10,.54),(.26,.54,.18),"drawbar","dark",.04)
    cylinder("Tow coupling shaft",(0,-3.42,.51),(0,-3.78,.51),.075,"drawbar","metal",20)
    ellipsoid("Tow coupling nose",(0,-3.73,.51),(.115,.22,.095),"drawbar","metal",20,10)
    cylinder("Coupling latch handle",(0,-3.64,.59),(0,-3.49,.72),.025,"drawbar","dark",12)
    cylinder("Drawbar parking support",(0,-3.05,.48),(0,-3.05,.17),.035,"drawbar","metal",12)
    box("Support foot",(0,-3.05,.15),(.18,.16,.045),"drawbar","dark",.015)
    for y in (-1.70,1.75):
        cylinder("Chassis crossmember",(-.85,y,.43),(.85,y,.43),.05,"chassis","dark",12)
    for y,length in [(-1.02,1.52),(1.37,.97)]:
        plate("Left window seal",(-1.163,y,1.91),length,.65,.032,"left-windows","dark",radius=.10)
        plate("Left window glazing",(-1.186,y,1.91),length-.10,.54,.014,"left-windows","glass",radius=.07)
    plate("Right window seal",(1.163,1.45,1.91),1.18,.65,.032,"right-window","dark",radius=.10)
    plate("Right window glazing",(1.186,1.45,1.91),1.08,.54,.014,"right-window","glass",radius=.07)
    plate("Front window seal",(0,-2.477,1.67),1.45,.60,.035,"front-window","dark","Y",.11)
    plate("Front window glazing",(0,-2.501,1.67),1.33,.49,.014,"front-window","glass","Y",.08)
    plate("Rear window seal",(0,2.479,1.83),1.30,.62,.035,"rear-window","dark","Y",.09)
    plate("Rear window glazing",(0,2.503,1.83),1.18,.50,.014,"rear-window","glass","Y",.065)
    plate("Entry door seal",(1.168,-.55,1.48),.71,1.76,.04,"entry-door","dark",radius=.10)
    plate("Entry door skin",(1.194,-.55,1.48),.64,1.68,.03,"entry-door","pearl",radius=.08)
    plate("Entry door glazing",(1.216,-.55,1.97),.40,.52,.015,"entry-door","glass",radius=.06)
    box("Entry door handle",(1.233,-.29,1.42),(.035,.05,.17),"entry-door","dark",.015)
    box("Caravan entry step",(1.21,-.55,.43),(.30,.72,.07),"entry-door","dark",.02)
    plate("Service hatch seal",(-1.168,1.28,1.1),1.0,.57,.033,"service-hatch","dark",radius=.06)
    plate("Service hatch lid",(-1.192,1.28,1.1),.93,.50,.018,"service-hatch","pearl",radius=.04)
    plate("Caravan rooflight surround",(0,.45,2.745),.88,.94,.07,"roof","pearl","Z",.09)
    plate("Caravan rooflight glazing",(0,.45,2.787),.73,.79,.018,"roof","glass","Z",.06)
    for side in (-1,1):
        plate("Caravan rear lamp",(side*.86,2.479,1.00),.21,.37,.04,"rear-panel","red","Y",.04)
        plate("Caravan reversing lens",(side*.86,2.504,1.02),.14,.09,.014,"rear-panel","white","Y",.02)
        box("Caravan rear lower protector",(side*.62,2.47,.63),(.77,.10,.15),"rear-panel","silver",.035)

def truck_cab(front,exposed_back=False):
    rear=front+2.35; axle=front+1.25
    for key,label,view,seed,normal in [
        ("cab-front","Front cab panel","FRONT",(0,front,1.60),(0,-1,0)),
        ("cab-roof","High cab roof","TOP",(0,front+1.4,3.48),(0,0,1)),
        ("left-cab-side","Left cab body","SIDE",(-1.22,front+.48,1.5),(-1,0,0)),
        ("right-cab-side","Right cab body","SIDE",(1.22,front+.48,1.5),(1,0,0)),
        ("left-cab-door","Left cab door and glazing","SIDE",(-1.25,front+1.1,2.2),(-1,0,0)),
        ("right-cab-door","Right cab door and glazing","SIDE",(1.25,front+1.1,2.2),(1,0,0)),
        ("windscreen","Truck windscreen and wipers","FRONT",(0,front-.06,2.35),(0,-1,0)),
        ("front-bumper","Front bumper and cooling grille","FRONT",(0,front-.07,.76),(0,-1,0)),
        ("headlights","Truck headlights and indicators","FRONT",(.91,front-.09,1.12),(0,-1,0)),
    ]: zone(key,label,view,seed,normal)
    if exposed_back:
        zone("cab-back","Rear of truck cab","REAR",(0,rear,2.4),(0,1,0))
    cab=loft("Original tall forward-control truck cab",[
        (front,1.11,.52,2.85,3.10),(front+.22,1.22,.50,3.12,3.40),
        (rear-.40,1.22,.50,3.26,3.52),(rear,1.15,.52,3.24,3.48)],
        "cab-front","silver",.055)
    wheel_cut(cab,axle,.61,2.5)
    def cab_zone(p):
        if p.z>3.07: return "cab-roof"
        if p.y<front+.10: return "cab-front"
        if exposed_back and p.y>rear-.10: return "cab-back"
        return "left-cab-side" if p.x<0 else "right-cab-side"
    partition_shell(cab,cab_zone)
    for side,label in [(-1,"left"),(1,"right")]:
        key=label+"-cab-door"
        plate(label+" truck door skin",(side*1.232,front+1.08,1.65),1.25,.80,.022,key,"silver",radius=.08)
        plate(label+" truck window seal",(side*1.235,front+1.06,2.40),1.27,.94,.026,key,"dark",radius=.09)
        plate(label+" truck door glass",(side*1.254,front+1.06,2.40),1.14,.81,.014,key,"glass",radius=.07)
        box(label+" truck door handle",(side*1.260,front+1.65,1.86),(.035,.22,.055),key,"dark",.015)
        for z in (.65,.90):
            box(label+" cab access step",(side*1.235,front+1.98,z),(.24,.48,.075),key,"dark",.025)
    plate("Truck windscreen seal",(0,front-.025,2.35),1.95,1.02,.04,"windscreen","dark","Y",.10)
    plate("Truck windscreen glass",(0,front-.054,2.35),1.81,.88,.018,"windscreen","glass","Y",.07)
    for side in (-1,1):
        cylinder("Truck windscreen wiper",(side*.60,front-.080,1.97),
            (side*.18,front-.095,2.35),.012,"windscreen","dark",10)
    plate("Cab sun visor",(0,front-.07,2.97),2.14,.11,.13,"cab-roof","dark","Y",.035)
    plate("Truck lower bumper",(0,front-.025,.66),2.34,.29,.16,"front-bumper","dark","Y",.07)
    plate("Truck cooling grille",(0,front-.045,1.22),1.65,.53,.07,"front-bumper","dark","Y",.05)
    for z in (1.06,1.18,1.30,1.42):
        box("Horizontal grille blade",(0,front-.088,z),(1.48,.018,.025),"front-bumper","metal",.008)
    for side in (-1,1):
        plate("Truck headlamp surround",(side*.925,front-.055,1.12),.38,.28,.08,"headlights","dark","Y",.06)
        plate("Truck headlamp lens",(side*.925,front-.104,1.14),.29,.17,.025,"headlights","white","Y",.04)
        plate("Truck front indicator",(side*1.045,front-.12,.99),.09,.07,.02,"headlights","amber","Y",.02)
    mirrors(front+.25,2.16,1.235)

def truck_chassis(front,rear,rear_axles):
    front_axle=front+1.25; fuel_y=front+3.35
    zone("chassis","Truck chassis and crossmembers","SIDE",(-.86,front+3.0,.75),(-1,0,0))
    zone("fuel-tank","External fuel tank","SIDE",(-1.20,fuel_y,.75),(-1,0,0))
    zone("equipment-box","Equipment storage box","SIDE",(1.22,fuel_y,.73),(1,0,0))
    zone("rear-mudguards","Rear wheel guards and mudflaps","SIDE",(1.28,rear_axles[0],1.10),(1,0,0))
    zone("rear-bumper","Rear underrun bumper","REAR",(0,rear+.1,.55),(0,1,0))
    zone("rear-lights","Rear truck lamps","REAR",(.95,rear+.1,.90),(0,1,0))
    for side,label in [(-1,"left"),(1,"right")]:
        box(label+" main chassis rail",(side*.79,(front+.15+rear)/2,.77),
            (.16,rear-front-.15,.24),"chassis","dark",.025)
        wheel(label.capitalize()+" front road wheel",side*1.075,front_axle,.52,.31,
            label+"-front-wheel",axle="front")
        for number,y in enumerate(rear_axles,1):
            wheel(label.capitalize()+" rear axle "+str(number)+" road wheel",side*1.075,y,.52,.31,
                label+"-rear-"+str(number)+"-wheel",axle="rear")
        start,end=rear_axles[0]-.60,rear_axles[-1]+.60
        box(label+" rear wheel guard",(side*1.075,(start+end)/2,1.13),
            (.40,end-start,.065),"rear-mudguards","dark",.025)
        box(label+" rear mudflap",(side*1.075,end+.03,.70),(.37,.045,.72),"rear-mudguards","rubber",.015)
    for y in (front+.65,front+2.65,(front+rear)/2,rear-.35):
        cylinder("Truck chassis crossmember",(-.90,y,.76),(.90,y,.76),.07,"chassis","dark",12)
    cylinder("Truck fuel tank",(-.97,fuel_y-.55,.75),(-.97,fuel_y+.55,.75),
        .27,"fuel-tank","metal",32)
    for y in (fuel_y-.32,fuel_y+.32):
        cylinder("Fuel tank securing band",(-.97,y-.035,.75),(-.97,y+.035,.75),
            .278,"fuel-tank","dark",32)
    box("Truck equipment box",(1.0,fuel_y,.76),(.44,1.1,.49),"equipment-box","silver",.045)
    plate("Equipment box door",(1.229,fuel_y,.76),.94,.38,.025,"equipment-box","dark",radius=.04)
    box("Equipment box latch",(1.249,fuel_y,.76),(.025,.12,.055),"equipment-box","metal",.012)
    plate("Rear underrun beam",(0,rear+.08,.55),2.20,.20,.18,"rear-bumper","silver","Y",.04)
    for side in (-1,1):
        box("Rear underrun support",(side*.75,rear-.04,.73),(.10,.12,.40),"rear-bumper","dark",.02)
        plate("Rear truck lamp",(side*.95,rear+.08,.92),.37,.18,.10,"rear-lights","red","Y",.035)
        plate("Rear truck reversing lamp",(side*1.04,rear+.139,.92),.12,.12,.02,"rear-lights","white","Y",.02)

def tractor():
    front,rear=-3.10,3.15
    truck_cab(front,True); truck_chassis(front,rear,[1.36,2.48])
    zone("fifth-wheel","Fifth-wheel coupling saddle","TOP",(0,1.05,1.22),(0,0,1))
    box("Fifth-wheel mounting platform",(0,1.14,1.03),(1.30,1.30,.16),"fifth-wheel","metal",.035)
    for side in (-1,1):
        box("Fifth-wheel saddle pedestal",(side*.40,1.10,1.16),(.22,.80,.18),"fifth-wheel","dark",.04)
    outline=[(-.56,.65),(-.56,1.62),(-.13,1.62),(-.10,1.20),
        (.10,1.20),(.13,1.62),(.56,1.62),(.56,.65)]
    polygon_plate("Open throat fifth-wheel saddle",[(x,y,1.29) for x,y in outline],
        "fifth-wheel","dark",.09)
    zone("rear-deck","Tractor rear chassis deck","TOP",(0,2.55,1.02),(0,0,1))
    plate("Tractor rear access deck",(0,2.58,1.00),1.40,.76,.08,"rear-deck","metal","Z",.035)
    for side in (-1,1):
        cylinder("Air line stand",(side*.34,-.63,1.09),(side*.34,-.63,1.82),.035,"cab-back","dark",12)
        cylinder("Air connector",(side*.34,-.63,1.82),(side*.34,-.42,1.82),.05,"cab-back","metal",16)

def cargo_rear_doors(back,bottom,top):
    mid=(bottom+top)/2
    zone("rear-frame","Rear cargo portal frame","REAR",(1.21,back,mid),(0,1,0))
    for side,label in [(-1,"left"),(1,"right")]:
        key="rear-"+label+"-door"
        zone(key,label.capitalize()+" rear cargo door","REAR",(side*.58,back+.04,mid),(0,1,0))
        plate(label+" cargo door",(side*.588,back+.025,mid),1.145,top-bottom-.16,.04,key,"pearl","Y",.035)
        box(label+" rear portal upright",(side*1.22,back,mid),(.065,.11,top-bottom),
            "rear-frame","metal",.015)
        cylinder(label+" door locking bar",(side*.36,back+.073,bottom+.23),
            (side*.36,back+.073,top-.23),.022,key,"metal",12)
        for z in (bottom+.35,top-.35):
            box(label+" locking bar guide",(side*.36,back+.085,z),(.11,.035,.07),key,"dark",.015)
        box(label+" locking handle",(side*.39,back+.10,mid-.22),(.28,.04,.06),key,"metal",.015)
    for z in (bottom+.025,top-.025):
        box("Rear portal crossrail",(0,back,z),(2.49,.11,.07),"rear-frame","metal",.015)

def box_truck():
    front,rear=-4.70,4.75; start=-2.18; bottom,top=1.22,3.82
    truck_cab(front); truck_chassis(front,rear,[2.63,3.77])
    for key,label,view,seed,normal in [
        ("cargo-front","Front cargo bulkhead","FRONT",(0,start,3.65),(0,-1,0)),
        ("cargo-roof","Box cargo roof","TOP",(0,1,top),(0,0,1)),
        ("left-box-panel","Left rigid box panel","SIDE",(-1.23,1,2.5),(-1,0,0)),
        ("right-box-panel","Right rigid box panel","SIDE",(1.23,1,2.5),(1,0,0)),
        ("rear-frame","Rear cargo portal frame","REAR",(1.21,rear,2.5),(0,1,0)),
    ]: zone(key,label,view,seed,normal)
    body=loft("Rigid dry-freight cargo box",[(start,1.23,bottom,top-.14,top),
        (rear,1.23,bottom,top-.14,top)],"left-box-panel","pearl",.035)
    def body_zone(p):
        if p.z>top-.13: return "cargo-roof"
        if p.y<start+.06: return "cargo-front"
        if p.y>rear-.06: return "rear-frame"
        return "left-box-panel" if p.x<0 else "right-box-panel"
    partition_shell(body,body_zone)
    for side,label in [(-1,"left"),(1,"right")]:
        for z in (bottom+.12,top-.14):
            box(label+" box edge rail",(side*1.245,(start+rear)/2,z),
                (.045,rear-start-.07,.065),label+"-box-panel","silver",.015)
        for y in (start+.12,rear-.12):
            box(label+" cargo corner cap",(side*1.247,y,(bottom+top)/2),
                (.045,.085,top-bottom-.18),label+"-box-panel","silver",.018)
    cargo_rear_doors(rear,bottom,top)

def curtain_truck():
    front,rear=-4.70,4.75; start=-2.18; bottom,top=1.23,3.77
    truck_cab(front); truck_chassis(front,rear,[2.63,3.77])
    API["MATERIALS"]["fabric"]=material("Neutral curtain fabric",(.60,.65,.68),0,.78)
    zone("cargo-front","Curtainsider front bulkhead","FRONT",(0,start-.04,3.63),(0,-1,0))
    zone("cargo-frame","Curtain tracks and cargo frame","SIDE",(1.27,1,3.75),(1,0,0))
    zone("cargo-roof","Curtainsider roof","TOP",(0,1,3.81),(0,0,1))
    plate("Curtainsider front bulkhead",(0,start,2.50),2.46,2.54,.09,"cargo-front","pearl","Y",.035)
    box("Curtainsider load floor",(0,(start+rear)/2,bottom),(2.43,rear-start,.12),
        "cargo-frame","silver",.015)
    plate("Curtainsider roof",(0,(start+rear)/2,top+.04),2.44,rear-start+.06,.08,
        "cargo-roof","pearl","Z",.055)
    for side,label in [(-1,"left"),(1,"right")]:
        key=label+"-curtain"
        zone(key,label.capitalize()+" curtain and tension straps","SIDE",
            (side*1.26,1,2.40),(side,0,0))
        vertices=[]; steps=42
        for index in range(steps+1):
            y=start+(rear-start)*index/steps
            outer=side*(1.235+.018*math.cos(index*math.pi))
            inner=outer-side*.025
            vertices.extend([(outer,y,bottom+.12),(outer,y,top-.05),
                (inner,y,top-.05),(inner,y,bottom+.12)])
        faces=[(3,2,1,0)]
        for index in range(steps):
            faces.extend([(index*4+j,index*4+(j+1)%4,(index+1)*4+(j+1)%4,
                (index+1)*4+j) for j in range(4)])
        faces.append(tuple(range(steps*4,steps*4+4)))
        mesh(label+" formed fabric curtain",vertices,faces,key,"fabric")
        for z in (bottom+.02,top-.02):
            box(label+" curtain track",(side*1.255,(start+rear)/2,z),
                (.07,rear-start+.03,.09),"cargo-frame","silver",.018)
        for index in range(12):
            y=start+.30+index*(rear-start-.60)/11
            box(label+" curtain tension strap",(side*1.276,y,2.48),
                (.018,.043,2.20),key,"dark",0)
            box(label+" curtain strap buckle",(side*1.293,y,1.39),
                (.035,.095,.14),key,"metal",0)
    cargo_rear_doors(rear,bottom,top)

def flatbed_truck():
    front,rear=-4.70,4.80; start,end=-2.18,4.94
    truck_cab(front,True); truck_chassis(front,rear,[2.62,3.78])
    zone("flatbed-deck","Open flatbed loading platform","TOP",(0,1,1.33),(0,0,1))
    zone("headboard","Open cargo headboard","REAR",(0,start+.07,2.6),(0,1,0))
    box("Flatbed platform",(0,(start+end)/2,1.24),(2.44,end-start,.16),
        "flatbed-deck","silver",.025)
    for index in range(10):
        x=(index-4.5)*.228
        box("Longitudinal loading-deck plank",(x,(start+end)/2,1.337),
            (.220,end-start-.06,.035),"flatbed-deck","pearl",.006)
    for side,label in [(-1,"left"),(1,"right")]:
        key=label+"-deck-rail"
        zone(key,label.capitalize()+" flatbed edge and stake pockets","SIDE",
            (side*1.27,1,1.24),(side,0,0))
        box(label+" outer flatbed rail",(side*1.235,(start+end)/2,1.24),
            (.095,end-start,.20),key,"metal",.02)
        for index in range(7):
            y=start+.25+index*(end-start-.50)/6
            box(label+" stake pocket",(side*1.282,y,1.19),(.09,.15,.22),key,"dark",.012)
    for x in (-1.16,-.58,0,.58,1.16):
        box("Headboard upright",(x,start+.02,2.13),(.07,.12,1.65),"headboard","metal",.012)
    for z in (1.34,2.93):
        box("Headboard crossrail",(0,start+.02,z),(2.39,.12,.10),"headboard","silver",.02)
    box("Rear flatbed end rail",(0,end,1.25),(2.44,.12,.20),"flatbed-deck","silver",.02)

def tipper_truck():
    front,rear=-4.70,4.65; start,end=-2.02,4.48
    truck_cab(front); truck_chassis(front,rear,[2.48,3.63])
    zone("tipper-floor","Open tipper bed floor","TOP",(0,1,1.46),(0,0,1))
    zone("front-headboard","Tipper front headboard","TOP",(0,start,2.71),(0,0,1))
    zone("tailgate","Tipper rear tailgate","REAR",(0,end+.05,2.1),(0,1,0))
    zone("tipper-ram","Tipping ram and mounting","SIDE",(.12,-1.2,1.10),(1,0,0))
    box("Tipper lower loading floor",(0,(start+end)/2,1.40),(2.10,end-start,.12),
        "tipper-floor","silver",.02)
    for side,label in [(-1,"left"),(1,"right")]:
        key=label+"-tipper-side"
        zone(key,label.capitalize()+" raised tipper side","SIDE",(side*1.19,1,2.1),(side,0,0))
        cross=[(side*1.01,1.43),(side*1.20,2.72),(side*1.28,2.72),(side*1.09,1.43)]
        vertices=[(x,y,z) for y in (start,end) for x,z in cross]
        faces=[(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
        mesh(label+" sloped tipper wall",vertices,faces,key,"pearl")
        cylinder(label+" upper rolled rail",(side*1.245,start,2.73),(side*1.245,end,2.73),
            .045,key,"silver",16)
        for index in range(6):
            y=start+.32+index*(end-start-.64)/5
            cylinder(label+" side reinforcement",(side*1.10,y,1.45),
                (side*1.29,y,2.72),.040,key,"silver",12)
    polygon_plate("Tipper front bulkhead",[(-1.01,start,1.43),(1.01,start,1.43),
        (1.20,start,2.72),(-1.20,start,2.72)],"front-headboard","pearl",.08)
    box("Tipper front top rail",(0,start,2.73),(2.48,.13,.10),"front-headboard","silver",.025)
    polygon_plate("Tipper tailgate",[(-1.01,end,1.43),(1.01,end,1.43),
        (1.20,end,2.72),(-1.20,end,2.72)],"tailgate","pearl",.08)
    box("Tailgate top rail",(0,end,2.73),(2.48,.13,.10),"tailgate","silver",.025)
    for x in (-.82,0,.82):
        cylinder("Tailgate reinforcement",(x,end+.06,1.47),(x,end+.06,2.69),
            .035,"tailgate","silver",12)
    for x in (-.80,.80):
        cylinder("Tailgate lower hinge",(x-.13,end+.08,1.45),(x+.13,end+.08,1.45),
            .065,"tailgate","metal",16)
    cylinder("Hydraulic tipping barrel",(0,-1.88,.84),(0,-1.15,1.15),.085,"tipper-ram","dark",20)
    cylinder("Hydraulic tipping piston",(0,-1.16,1.15),(0,-.62,1.38),.049,"tipper-ram","metal",16)
    box("Tipping hinge crossmember",(0,end-.15,1.20),(1.95,.19,.18),"tipper-ram","dark",.025)

def tanker_truck():
    front,rear=-4.70,4.80
    truck_cab(front); truck_chassis(front,rear,[2.63,3.77])
    for key,label,view,seed,normal in [
        ("tank-body","Cylindrical tank body","SIDE",(1.08,1,2.30),(1,0,0)),
        ("tank-front","Rounded front tank end","FRONT",(0,-1.9,3.10),(0,-.6,.8)),
        ("tank-rear","Rounded rear tank end","REAR",(0,4.35,2.3),(0,1,0)),
        ("tank-mounts","Tank straps and cradle mounts","SIDE",(1.11,.1,2.30),(1,0,0)),
        ("top-hatches","Tank top hatches","TOP",(0,-.40,3.52),(0,0,1)),
        ("walkway","Tank top walkway and safety rail","TOP",(.52,1.0,3.44),(0,0,1)),
        ("rear-ladder","Tank rear access ladder","REAR",(-.80,4.50,2.0),(0,1,0)),
        ("discharge-pipe","Tank outlet and valve","SIDE",(1.24,1.4,1.14),(1,0,0)),
    ]: zone(key,label,view,seed,normal)
    profile=[(-2.08,.08),(-2.02,.43),(-1.85,.79),(-1.62,1.02),(-1.44,1.08),
        (3.77,1.08),(3.96,1.02),(4.19,.79),(4.36,.43),(4.42,.08)]
    count=48;vertices=[]
    for y,r in profile:
        vertices.extend([(r*math.cos(j*2*math.pi/count),y,2.30+r*math.sin(j*2*math.pi/count))
            for j in range(count)])
    faces=[tuple(reversed(range(count)))]
    for row in range(len(profile)-1):
        faces.extend([(row*count+j,row*count+(j+1)%count,(row+1)*count+(j+1)%count,
            (row+1)*count+j) for j in range(count)])
    faces.append(tuple(range((len(profile)-1)*count,len(profile)*count)))
    body=mesh("Original swept round-ended tank",vertices,faces,"tank-body","silver",True)
    partition_shell(body,lambda p:"tank-front" if p.y<-1.44 else ("tank-rear" if p.y>3.77 else "tank-body"))
    for obj in bpy.context.scene.objects:
        if obj.type=="MESH" and obj.get("damageZoneId") in ("tank-body","tank-front","tank-rear"):
            for face in obj.data.polygons: face.use_smooth=len(face.vertices)==4
    for y in (-.70,1.35,3.30):
        cylinder("Tank retaining strap",(0,y-.04,2.30),(0,y+.04,2.30),1.105,"tank-mounts","dark",48)
        box("Tank cradle crossbeam",(0,y,1.13),(2.05,.16,.16),"tank-mounts","metal",.025)
        for side in (-1,1):
            cylinder("Tank cradle diagonal",(side*.70,y,1.13),(side*.91,y,1.77),
                .055,"tank-mounts","metal",12)
    for y in (-.40,2.12):
        cylinder("Tank hatch collar",(0,y,3.34),(0,y,3.49),.26,"top-hatches","metal",32)
        cylinder("Tank hatch lid",(0,y,3.49),(0,y,3.535),.29,"top-hatches","dark",32)
        box("Hatch lifting handle",(0,y,3.58),(.23,.045,.07),"top-hatches","metal",.016)
    box("Top access walkway",(.52,1.05,3.44),(.36,5.45,.065),"walkway","metal",.015)
    plate("Rear ladder landing",(-.20,4.00,3.50),1.80,1.00,.065,"walkway","metal","Z",.04)
    for y in (-1.30,.10,1.50,2.90,3.72):
        cylinder("Walkway rail upright",(.73,y,3.43),(.73,y,3.90),.021,"walkway","metal",12)
        cylinder("Walkway support",(.52,y,3.23),(.52,y,3.42),.035,"walkway","dark",12)
    cylinder("Walkway upper rail",(.73,-1.30,3.90),(.73,3.72,3.90),.023,"walkway","metal",12)
    for x in (-1.03,-.60):
        cylinder("Rear ladder stile",(x,4.50,1.03),(x,4.50,3.55),.027,"rear-ladder","metal",12)
    for z in (1.10,1.42,1.74,2.06,2.38,2.70,3.02,3.34):
        cylinder("Rear ladder rung",(-1.03,4.50,z),(-.60,4.50,z),.024,"rear-ladder","metal",12)
    for z in (1.42,2.70):
        cylinder("Ladder mounting bracket",(-.80,3.97,z),(-.80,4.50,z),.035,"rear-ladder","dark",12)
    cylinder("Tank discharge elbow",(.55,1.40,1.40),(1.18,1.40,1.14),.085,"discharge-pipe","metal",20)
    cylinder("Discharge valve body",(1.13,1.40,1.14),(1.28,1.40,1.14),.13,"discharge-pipe","dark",24)
    cylinder("Discharge cap",(1.28,1.40,1.14),(1.31,1.40,1.14),.105,"discharge-pipe","metal",24)

def transporter_truck():
    front,rear=-5.70,5.62; start,end=-3.20,5.63
    truck_cab(front,True); truck_chassis(front,rear,[2.38,3.55,4.72])
    for key,label,view,seed,normal in [
        ("lower-deck","Open lower carrier tracks","TOP",(.78,0,1.31),(0,0,1)),
        ("upper-deck","Open upper carrier tracks","TOP",(.78,0,3.58),(0,0,1)),
        ("left-carrier-frame","Left transporter support frame","SIDE",(-1.24,0,2.45),(-1,0,0)),
        ("right-carrier-frame","Right transporter support frame","SIDE",(1.24,0,2.45),(1,0,0)),
        ("rear-loading-ramps","Rear loading ramps and hinges","REAR",(.78,5.65,1.35),(0,1,0)),
        ("front-carrier-bridge","Upper carrier bridge above cab","TOP",(.78,-3.65,3.61),(0,0,1)),
    ]: zone(key,label,view,seed,normal)
    for side,label in [(-1,"left"),(1,"right")]:
        x=side*.79
        box(label+" lower loading track",(x,(start+end)/2,1.29),(.57,end-start,.12),
            "lower-deck","silver",.015)
        box(label+" upper loading track",(x,(start+end)/2,3.57),(.57,end-start,.12),
            "upper-deck","silver",.015)
        box(label+" overcab carrier track",(x,-3.72,3.63),(.57,1.08,.12),
            "front-carrier-bridge","silver",.015)
        for deck_z,key in [(1.29,"lower-deck"),(3.57,"upper-deck")]:
            for y in (start+.25,-1.55,.20,1.95,3.70,5.30):
                box(label+" track transverse grip",(x,y,deck_z+.073),(.53,.065,.026),key,"dark",0)
        frame=label+"-carrier-frame"
        for y in (-3.10,-.20,2.70,5.37):
            box(label+" carrier upright",(side*1.20,y,2.43),(.11,.13,2.36),frame,"dark",.012)
        for z in (1.34,3.59):
            box(label+" carrier side beam",(side*1.20,(start+end)/2,z),
                (.12,end-start+.05,.16),frame,"metal",.015)
        for y in (-3.10,-.20,2.70):
            cylinder(label+" diagonal carrier brace",(side*1.20,y,1.42),
                (side*1.20,y+2.67,3.49),.035,frame,"dark",12)
        cylinder(label+" carrier upper safety rail",(side*1.20,start,3.91),
            (side*1.20,end,3.91),.025,frame,"metal",12)
        for y in (-3.10,-.20,2.70,5.37):
            cylinder(label+" safety rail post",(side*1.20,y,3.61),
                (side*1.20,y,3.91),.021,frame,"metal",12)
        box(label+" folded rear loading ramp",(x,end+.09,1.66),(.57,.13,.75),
            "rear-loading-ramps","metal",.025)
        cylinder(label+" rear ramp hinge",(x-.30,end+.10,1.32),(x+.30,end+.10,1.32),
            .075,"rear-loading-ramps","dark",16)
    for y in (start+.13,-1.6,.2,2.0,3.8,end-.10):
        for z,key in [(1.22,"lower-deck"),(3.49,"upper-deck")]:
            box("Carrier deck crossmember",(0,y,z),(2.40,.10,.10),key,"dark",0)
    for side in (-1,1):
        cylinder("Upper bridge support",(side*1.08,-3.43,3.18),(side*1.08,-3.43,3.60),
            .055,"front-carrier-bridge","dark",12)

def get_builders(api):
    names=("zone","loft","elliptical_loft","box","plate","polygon_plate","cylinder",
        "ellipsoid","arch","wheel","wheel_cut","partition_body","bevel","mesh",
        "apply_modifier","mirrors","front_lamps","material","bpy","math","Vector")
    globals().update({name:api[name] for name in names})
    globals()["API"]=api
    return {"caravan-v1":caravan,"hgv-tractor-v1":tractor,"hgv-box-v1":box_truck,
        "hgv-curtain-v1":curtain_truck,"hgv-flatbed-v1":flatbed_truck,
        "hgv-tipper-v1":tipper_truck,"hgv-tanker-v1":tanker_truck,
        "hgv-transporter-v1":transporter_truck}
