"""Original car/light-commercial silhouettes for CarMazium schema-2 references.

All profiles and panel outlines below are authored geometry, in Blender metres
with the nose toward -Y. The common exporter supplies +Y-up/+Z-front GLBs.
"""


def get_builders(api):
    bpy, math, Vector = api['bpy'], api['math'], api['Vector']
    zone, mesh = api['zone'], api['mesh']
    loft, box, plate = api['loft'], api['box'], api['plate']
    polygon_plate, cylinder, ellipsoid = api['polygon_plate'], api['cylinder'], api['ellipsoid']
    wheel, wheel_cut, arch = api['wheel'], api['wheel_cut'], api['arch']
    bevel, apply_modifier = api['bevel'], api['apply_modifier']

    def partition_body(obj, classifier):
        # A cut semantic fragment is open. Recalculating its normals in isolation
        # can invert a roof or door, so preserve the original closed solid's winding.
        groups = {}
        normal_matrix = obj.matrix_world.to_3x3().inverted().transposed()
        for polygon in obj.data.polygons:
            groups.setdefault(classifier(polygon.center), []).append(polygon)
        for key, polygons in groups.items():
            zone(key)
            vertices, mapping, faces, normals = [], {}, [], []
            for polygon in polygons:
                face = []
                for old in polygon.vertices:
                    if old not in mapping:
                        mapping[old] = len(vertices)
                        vertices.append(tuple(obj.matrix_world @ obj.data.vertices[old].co))
                    face.append(mapping[old])
                faces.append(face)
                normals.append((normal_matrix @ polygon.normal).normalized())
            part = mesh(obj.name+' '+key, vertices, faces, key, 'silver')
            for polygon, expected in zip(part.data.polygons, normals):
                if polygon.normal.dot(expected) < 0:
                    polygon.flip()
            part.data.update()
        bpy.data.objects.remove(obj, do_unlink=True)

    def interpolate(rows, y):
        if y <= rows[0][0]:
            return rows[0][1:]
        if y >= rows[-1][0]:
            return rows[-1][1:]
        for a, b in zip(rows, rows[1:]):
            if a[0] <= y <= b[0]:
                t = (y-a[0])/(b[0]-a[0])
                return tuple(x+(z-x)*t for x, z in zip(a[1:], b[1:]))

    def union(first, second):
        modifier = first.modifiers.new('Single continuous original body envelope', 'BOOLEAN')
        modifier.operation, modifier.solver, modifier.object = 'UNION', 'EXACT', second
        apply_modifier(first, modifier)
        bpy.data.objects.remove(second, do_unlink=True)
        return first

    def greenhouse(name, rows, key='roof'):
        # Each cross-section is a trapezoid: y, sill width/height, roof width/height.
        vertices = []
        for y, wb, zb, wt, zt in rows:
            vertices += [(-wb,y,zb), (-wt,y,zt), (wt,y,zt), (wb,y,zb)]
        faces = [tuple(reversed(range(4)))]
        for index in range(len(rows)-1):
            faces += [(index*4+j, index*4+(j+1)%4, (index+1)*4+(j+1)%4,
                       (index+1)*4+j) for j in range(4)]
        faces.append(tuple(range((len(rows)-1)*4, len(rows)*4)))
        return bevel(mesh(name, vertices, faces, key, 'silver'), .025, 3)

    def pane(name, vertices, key, outward, inset=.91):
        # Glazing sits outside its authored body plane. A real frame surrounds it.
        outward = Vector(outward).normalized()
        vertices = [Vector(v) for v in vertices]
        centre = sum(vertices, Vector())/len(vertices)
        polygon_plate(name+' seal', [tuple(v+outward*.014) for v in vertices], key, 'dark', .012)
        polygon_plate(name+' glass', [tuple(centre+(v-centre)*inset+outward*.028) for v in vertices],
                      key, 'glass', .010)

    def windscreen(rows, key='windscreen', rear=False):
        a, b = (rows[-2], rows[-1]) if rear else (rows[0], rows[1])
        # Front/rear glazing follows the broad roof-plane segment exactly.
        ya, wa, za = a[0], a[3]*.92, a[4]+.012
        yb, wb, zb = b[0], b[3]*.92, b[4]+.012
        vertices = [(-wa,ya,za), (wa,ya,za), (wb,yb,zb), (-wb,yb,zb)]
        normal = Vector((0, -(zb-za), yb-ya)).normalized()
        if rear and normal.y < 0:
            normal = -normal
        if not rear and normal.y > 0:
            normal = -normal
        zone(key, 'Rear glazing' if rear else 'Windscreen and wipers', 'REAR' if rear else 'FRONT',
             (0,(ya+yb)/2,(za+zb)/2), tuple(normal))
        pane('Raked rear glazing' if rear else 'Broad raked windscreen', vertices, key, normal, .91)
        if not rear:
            lower = Vector((0,ya,za))
            upper = Vector((0,yb,zb))
            for side in (-1,1):
                start = lower.lerp(upper,.13) + Vector((side*wa*.50,0,0)) + normal*.044
                end = lower.lerp(upper,.42) + Vector((side*wa*.16,0,0)) + normal*.044
                cylinder('Short fitted wiper', start, end, .008, key, 'dark', 8)

    def side_glass(profile, sign, polygon, key, name):
        vertices = []
        for y, z in polygon:
            wb, zb, wt, zt = interpolate(profile['cabin'], y)
            t = max(0,min(1,(z-zb)/(zt-zb)))
            x = wb+(wt-wb)*t
            vertices.append((sign*x,y,z))
        pane(name, vertices, key, (sign,0,0), .92)

    def car_mirrors(y, z, halfwidth):
        for sign, label in [(-1,'left'),(1,'right')]:
            key = zone(label+'-mirror', label.capitalize()+' door mirror', 'SIDE',
                       (sign*(halfwidth+.13),y,z), (sign,0,0))
            cylinder('Short mirror stalk', (sign*(halfwidth-.15),y+.04,z-.045),
                     (sign*(halfwidth+.11),y,z), .017, key, 'dark', 12)
            # Distinct tessellation prevents optional left/right index-buffer reuse
            # from changing the GLB layout between otherwise identical exports.
            ellipsoid('Rounded neutral mirror shell', (sign*(halfwidth+.13),y,z),
                      (.085,.128,.065), key, 'silver', 16 if sign<0 else 18, 8)
            plate('Mirror reflective insert', (sign*(halfwidth+.145),y+.112,z),
                  .135,.082,.012, key, 'glass', 'Y', .025)

    def lighting(front, rear, halfwidth, frontz, rearz, sport=False, tall=False,
                 rear_width=None, front_bumper_z=.50, rear_bumper_z=.52):
        rear_width = halfwidth if rear_width is None else rear_width
        zone('front-bumper','Front bumper and air intake','FRONT',(0,front,.58),(0,-1,0))
        zone('rear-bumper','Rear bumper','REAR',(0,rear,.58),(0,1,0))
        plate('Neutral front lower intake', (0,front-.025,front_bumper_z+.10), halfwidth*1.13,.16,.045,
              'front-bumper','dark','Y',.045)
        for j in range(2):
            box('Unbranded intake horizontal blade',(0,front-.054,front_bumper_z+.07+j*.065),
                (halfwidth*.99,.018,.012),'front-bumper','metal',.004)
        plate('Front lower painted chin',(0,front-.013,front_bumper_z-.08),halfwidth*1.70,.095,.09,
              'front-bumper','dark' if sport else 'silver','Y',.035)
        plate('Rear lower protector',(0,rear+.026,rear_bumper_z),rear_width*1.79,.16,.075,
              'rear-bumper','dark','Y',.045)
        plate('Neutral rear registration recess',(0,rear+.045,rearz-.10),.48,.14,.026,
              'rear-bumper','dark','Y',.018)
        for sign,label in [(-1,'left'),(1,'right')]:
            key=zone(label+'-headlight',label.capitalize()+' headlamp','FRONT',
                     (sign*halfwidth*.70,front-.03,frontz),(0,-1,0))
            plate('Sculpted headlamp bezel',(sign*halfwidth*.70,front-.018,frontz),
                  .39,.13 if sport else .17,.05,key,'dark','Y',.035)
            plate('Frosted unbranded headlamp',(sign*halfwidth*.70,front-.049,frontz+.006),
                  .335,.085 if sport else .115,.020,key,'white','Y',.025)
            plate('Outer amber indicator',(sign*halfwidth*.875,front-.062,frontz),
                  .035,.07,.014,key,'amber','Y',.01)
            key=zone(label+'-rear-light',label.capitalize()+' rear lamp','REAR',
                     (sign*rear_width*.77,rear+.04,rearz),(0,1,0))
            plate('Rear lamp housing',(sign*rear_width*.77,rear+.018,rearz),
                  .18 if tall else .35,.38 if tall else .13,.046,key,'dark','Y',.035)
            plate('Red rear lamp lens',(sign*rear_width*.77,rear+.049,rearz+.005),
                  .13 if tall else .29,.31 if tall else .085,.02,key,'red','Y',.025)
            plate('Reverse lens',(sign*rear_width*.77,rear+.063,rearz-.018),
                  .09,.035,.012,key,'white','Y',.009)

    def body_side_point(profile, sign, y, z, offset=.009):
        width = interpolate(profile['body'],y)[0]
        return (sign*(width+offset),y,z)

    def door_detail(profile, sign, label, key, start, end):
        belt=profile['belt']
        handle_y=end-.16
        zone(key,label,'SIDE',body_side_point(profile,sign,(start+end)/2,belt-.20), (sign,0,0))
        for y in (start,end):
            bottom=profile['body'][len(profile['body'])//2][2]+.08
            for axle in profile['axles']:
                r=profile['tyre']+.055
                if abs(y-axle)<r:
                    bottom=max(bottom,r*.86+math.sqrt(r*r-(y-axle)**2)+.018)
            cylinder('Precise lower door shut line', body_side_point(profile,sign,y,bottom),
                     body_side_point(profile,sign,y,belt-.015), .004, key, 'dark', 6)
        point=body_side_point(profile,sign,handle_y,belt-.13,.022)
        box('Recessed door handle',point,(.035,.155,.034),key,'dark',.012)

    def closed_vehicle(profile):
        front,rear=profile['body'][0][0],profile['body'][-1][0]
        width=max(row[1] for row in profile['body'])
        belt, cabin = profile['belt'], profile['cabin']
        two_door=profile.get('two_door',False)
        cargo=profile.get('cargo',False)
        door_front,door_middle,door_rear=profile['doors']
        backkey='rear-header' if cargo else ('boot-lid' if profile['rear']=='boot' else 'tailgate')
        for key,label,view,seed,normal in [
            ('bonnet','Bonnet','FRONT',(0,(front+cabin[0][0])/2,belt),(0,-.3,1)),
            ('roof','Roof','TOP',(0,(cabin[1][0]+cabin[-2][0])/2,max(r[4] for r in cabin)),(0,0,1)),
            (backkey,('Rear header and pillars' if cargo else ('Boot lid' if backkey=='boot-lid' else 'Rear tailgate')),'REAR',
             (0,rear-.08,belt+.05),(0,1,.25)),
            ('underbody','Lower underbody','SIDE',(0,0,.35),(0,0,-1)),
        ]: zone(key,label,view,seed,normal)
        for sign,label in [(-1,'left'),(1,'right')]:
            zone(label+'-front-wing',label.capitalize()+' front wing','SIDE',
                 (sign*width,profile['axles'][0],belt-.1),(sign,0,0))
            zone(label+'-rear-quarter',label.capitalize()+' rear quarter','SIDE',
                 (sign*width,profile['axles'][1]+.22,belt-.05),(sign,0,0))
            zone(label+'-sill',label.capitalize()+' lower sill','SIDE',
                 (sign*width,0,profile['body'][2][2]+.07),(sign,0,-.1))
        def classify(p):
            side='left' if p.x<0 else 'right'
            if p.z < profile['body'][2][2]+.07:
                return 'underbody' if abs(p.x)<width*.75 else side+'-sill'
            if p.y < front+.13:
                return 'front-bumper'
            if p.y > rear-.13:
                if p.z<belt-.22:
                    return 'rear-bumper'
                if cargo:
                    return 'rear-left-door' if p.x<0 else 'rear-right-door'
                return backkey
            if abs(p.x)<width*.73 and p.z>belt-.08:
                if p.y < cabin[0][0]+.03:
                    return 'bonnet'
                if p.y > cabin[-1][0]-.03:
                    return backkey
                if p.z > belt+.11:
                    if p.y<cabin[1][0]+.03:
                        return 'windscreen'
                    if p.y>cabin[-2][0]-.03:
                        return backkey if cargo else 'rear-window'
                    return 'roof'
            if p.y<door_front:
                return side+'-front-wing'
            if p.y<door_middle:
                return side+'-front-door'
            if cargo:
                if p.x>0 and p.y<door_rear:
                    return 'sliding-door'
                return side+'-cargo-panel'
            if not two_door and p.y<door_rear:
                return side+'-rear-door'
            return side+'-rear-quarter'
        body=loft(profile['name']+' lower sculpted shell',profile['body'],'bonnet','silver',.028)
        union(body,greenhouse(profile['name']+' distinct upper cabin',cabin))
        for y in profile['axles']:
            wheel_cut(body,y,profile['tyre']+.055,width*2)
        partition_body(body,classify)
        for sign,label in [(-1,'left'),(1,'right')]:
            for y,axle in zip(profile['axles'],('front','rear')):
                wheel(label.capitalize()+' '+axle+' road wheel',sign*profile['track'],y,
                      profile['tyre'],profile.get('tyre_width',.21),label+'-'+axle+'-wheel',axle=axle)
                if profile.get('arch_trim'):
                    obj=arch('Separate dark arch protector',y,profile['tyre'],profile['tyre']+.058,
                             .055,label+'-front-wing' if axle=='front' else label+'-rear-quarter',
                             'dark',-1.35,1.35)
                    obj.location.x=sign*(width+.015)
            door_detail(profile,sign,label.capitalize()+' front door',label+'-front-door',door_front,door_middle)
            side_glass(profile,sign,profile['front_window'],label+'-front-door',label+' front door glazing')
            if not two_door and not cargo:
                door_detail(profile,sign,label.capitalize()+' rear door',label+'-rear-door',door_middle+.025,door_rear)
                side_glass(profile,sign,profile['rear_window'],label+'-rear-door',label+' rear door glazing')
            if profile.get('quarter_window'):
                side_glass(profile,sign,profile['quarter_window'],label+'-rear-quarter',label+' fixed quarter glazing')
            if cargo:
                key=zone(label+'-cargo-panel',label.capitalize()+' solid cargo body','SIDE',
                         (sign*width,1.25,belt+.35),(sign,0,0))
                cylinder('Cargo waist protector',(sign*(width+.012),-.10,belt-.32),
                         (sign*(width+.012),rear-.25,belt-.32),.025,key,'dark',8)
        windscreen(cabin)
        if not cargo:
            windscreen(cabin,'rear-window',True)
        car_mirrors(profile['mirror_y'],belt+.17,width*.97)
        front_light_z=min(profile['lamp_z'],profile['body'][0][4]-.10)
        rear_light_z=profile.get('rear_lamp_z',belt-.03)
        if not cargo:
            rear_light_z=min(rear_light_z,profile['body'][-1][4]-.10)
        lighting(front,rear,width,front_light_z,rear_light_z,
                 profile.get('sport',False),cargo,rear_width=profile['body'][-1][1],
                 front_bumper_z=profile['body'][0][2]+.12,rear_bumper_z=profile['body'][-1][2]+.10)
        if profile.get('rails'):
            for side in (-1,1):
                a=cabin[1]; b=cabin[-2]
                cylinder('Long roof luggage rail',(side*a[3]*.86,a[0]+.1,a[4]+.075),
                         (side*b[3]*.86,b[0]-.1,b[4]+.075),.018,'roof','metal',12)
                for row,delta in [(a,.15),(b,-.15)]:
                    box('Roof rail support',(side*row[3]*.86,row[0]+delta,row[4]+.035),
                        (.055,.11,.07),'roof','dark',.018)
        if cargo:
            zone('sliding-door','Right sliding cargo door','SIDE',(width,.45,belt+.25),(1,0,0))
            for y in (door_middle+.03,door_rear):
                cylinder('Sliding cargo door tall shut line',(width+.018,y,.55),
                         (width+.018,y,cabin[2][4]-.13),.005,'sliding-door','dark',8)
            box('External sliding door runner',(width+.025,.65,belt+.75),
                (.035,2.20,.035),'sliding-door','metal',.01)
            box('Sliding door vertical handle',(width+.04,door_rear-.13,belt+.22),
                (.04,.055,.20),'sliding-door','dark',.014)
            for side,label in [(-1,'left'),(1,'right')]:
                key=zone('rear-'+label+'-door',label.capitalize()+' rear loading door','REAR',
                         (side*width*.46,rear+.02,belt+.20),(0,1,0))
                plate(label+' rear loading door face',(side*width*.47,rear+.018,1.30),
                      width*.89,1.37,.025,key,'silver','Y',.045)
                box('Rear loading door pull',(side*.10,rear+.043,1.26),(.045,.035,.18),key,'dark',.012)
                for z in (.77,1.80):
                    box('Exposed loading door hinge',(side*width*.90,rear+.04,z),
                        (.055,.04,.10),key,'metal',.009)
        else:
            plate('Rear opening handle',(0,rear+.04,min(belt+.03,profile['body'][-1][4]-.15)),
                  .23,.045,.025,backkey,'dark','Y',.014)

    # Non-affine silhouettes: differing section counts, pillars, doors, rooflines and overhangs.
    sedan={
        'name':'Four-door three-box saloon','rear':'boot','belt':.98,'track':.84,'tyre':.33,
        'axles':(-1.43,1.42),'doors':(-.92,.12,1.13),'mirror_y':-.73,'lamp_z':.82,
        'body':[(-2.28,.79,.35,.70,.83),(-2.11,.88,.34,.84,.95),(-1.36,.91,.34,.89,1.0),
                (-.92,.92,.34,.89,1.0),(.12,.92,.34,.90,1.0),(1.13,.90,.35,.88,.99),
                (1.70,.89,.36,.86,.99),(2.22,.82,.38,.80,.93),(2.30,.78,.42,.75,.86)],
        'cabin':[(-.86,.83,.90,.80,1.01),(-.31,.83,.90,.70,1.45),
                 (.69,.82,.90,.70,1.47),(1.27,.80,.90,.77,1.04)],
        'front_window':[(-.72,1.035),(-.30,1.385),(.07,1.395),(.07,1.035)],
        'rear_window':[(.18,1.035),(.18,1.397),(.65,1.408),(1.10,1.045)],
    }
    hatchback={
        'name':'Compact five-door hatchback','rear':'hatch','belt':.97,'track':.815,'tyre':.32,
        'axles':(-1.28,1.20),'doors':(-.82,.13,1.10),'mirror_y':-.72,'lamp_z':.83,
        'body':[(-2.03,.76,.34,.72,.83),(-1.87,.85,.33,.86,.97),(-1.30,.88,.33,.89,1.0),
                (-.82,.89,.33,.89,1.0),(.13,.89,.33,.89,1.01),(1.10,.87,.34,.90,1.04),
                (1.69,.84,.37,.96,1.07),(2.0,.78,.42,.89,1.0)],
        'cabin':[(-.82,.80,.90,.77,1.02),(-.26,.81,.90,.70,1.54),
                 (.95,.80,.91,.69,1.56),(1.82,.78,.94,.73,1.12)],
        'front_window':[(-.68,1.045),(-.24,1.47),(.09,1.48),(.09,1.045)],
        'rear_window':[(.19,1.05),(.19,1.48),(.88,1.50),(1.08,1.37),(1.08,1.07)],
        'quarter_window':[(1.20,1.10),(1.20,1.38),(1.62,1.17)],
    }
    suv={
        'name':'Upright five-door utility body','rear':'hatch','belt':1.13,'track':.93,'tyre':.385,
        'tyre_width':.255,'axles':(-1.43,1.48),'doors':(-.93,.18,1.20),'mirror_y':-.77,
        'lamp_z':1.02,'rear_lamp_z':1.14,'rails':True,'arch_trim':True,
        'body':[(-2.35,.84,.48,.90,1.02),(-2.18,.95,.46,1.02,1.16),(-1.48,.99,.46,1.06,1.18),
                (-.93,1,.46,1.07,1.19),(.18,1.0,.47,1.07,1.20),(1.20,.99,.47,1.09,1.21),
                (1.93,.96,.49,1.09,1.22),(2.32,.89,.54,1.02,1.15)],
        'cabin':[(-.90,.91,1.05,.88,1.21),(-.35,.92,1.05,.81,1.78),
                 (1.25,.90,1.07,.79,1.82),(2.08,.85,1.09,.81,1.27)],
        'front_window':[(-.75,1.20),(-.34,1.70),(.12,1.72),(.12,1.20)],
        'rear_window':[(.24,1.21),(.24,1.73),(1.16,1.76),(1.16,1.23)],
        'quarter_window':[(1.30,1.25),(1.30,1.73),(1.87,1.36),(1.87,1.27)],
    }
    estate={
        'name':'Long low estate with full cargo roof','rear':'hatch','belt':1.0,'track':.855,'tyre':.34,
        'axles':(-1.50,1.49),'doors':(-.94,.15,1.20),'mirror_y':-.78,'lamp_z':.87,
        'rails':True,'body':[(-2.43,.79,.35,.74,.87),(-2.23,.89,.34,.87,.98),
                (-1.50,.93,.34,.91,1.03),(-.94,.94,.34,.91,1.03),(.15,.94,.34,.92,1.04),
                (1.20,.93,.35,.92,1.05),(1.95,.92,.36,.94,1.07),(2.44,.85,.41,.89,1.02)],
        'cabin':[(-.89,.85,.92,.82,1.06),(-.34,.86,.92,.75,1.50),
                 (1.72,.85,.95,.74,1.53),(2.27,.82,.96,.78,1.15)],
        'front_window':[(-.74,1.07),(-.33,1.44),(.09,1.45),(.09,1.07)],
        'rear_window':[(.21,1.08),(.21,1.45),(1.14,1.47),(1.14,1.10)],
        'quarter_window':[(1.28,1.12),(1.28,1.47),(1.69,1.47),(2.08,1.19),(2.08,1.13)],
    }
    coupe={
        'name':'Low two-door coupe with long doors','rear':'boot','belt':.94,'track':.87,'tyre':.335,
        'axles':(-1.45,1.32),'doors':(-.83,.74,.74),'mirror_y':-.69,'lamp_z':.78,
        'sport':True,'two_door':True,
        'body':[(-2.27,.80,.32,.65,.79),(-2.08,.91,.31,.79,.91),(-1.39,.95,.31,.85,.98),
                (-.83,.955,.32,.85,.98),(.30,.955,.32,.87,1.0),(.74,.95,.33,.88,1.01),
                (1.46,.92,.34,.89,1.02),(2.20,.83,.39,.78,.92)],
        'cabin':[(-.79,.84,.88,.81,1.0),(-.27,.83,.88,.71,1.36),
                 (.59,.82,.89,.70,1.37),(1.38,.80,.91,.76,1.05)],
        'front_window':[(-.65,1.02),(-.26,1.30),(.56,1.31),(.68,1.25),(.68,1.03)],
        'quarter_window':[(.82,1.05),(.82,1.26),(1.20,1.10)],
    }
    mpv={
        'name':'Tall seven-seat passenger MPV','rear':'hatch','belt':1.10,'track':.91,'tyre':.35,
        'axles':(-1.47,1.45),'doors':(-1.12,.02,1.25),'mirror_y':-1.0,'lamp_z':.97,
        'body':[(-2.37,.81,.39,.82,.96),(-2.18,.93,.37,.96,1.10),(-1.47,.98,.37,1.02,1.14),
                (-1.12,.99,.37,1.03,1.15),(.02,.99,.38,1.03,1.15),(1.25,.98,.38,1.06,1.19),
                (1.94,.95,.40,1.08,1.21),(2.32,.87,.46,1.02,1.15)],
        'cabin':[(-1.46,.90,1.02,.87,1.17),(-.72,.91,1.02,.80,1.83),
                 (1.48,.89,1.06,.79,1.86),(2.12,.86,1.08,.81,1.29)],
        'front_window':[(-1.25,1.20),(-.70,1.77),(-.04,1.78),(-.04,1.20)],
        'rear_window':[(.08,1.22),(.08,1.78),(1.19,1.80),(1.19,1.25)],
        'quarter_window':[(1.32,1.28),(1.32,1.79),(1.47,1.79),(1.92,1.40),(1.92,1.29)],
    }
    panelvan={
        'name':'Medium-roof commercial panel van','rear':'barn','belt':1.16,'track':.945,'tyre':.37,
        'tyre_width':.235,'axles':(-1.68,1.62),'doors':(-1.37,-.33,1.45),
        'mirror_y':-1.42,'lamp_z':1.07,'rear_lamp_z':1.33,'cargo':True,
        'body':[(-2.58,.85,.43,.93,1.08),(-2.39,.97,.41,1.06,1.19),(-1.68,1.01,.41,1.10,1.22),
                (-1.37,1.02,.41,1.10,1.22),(-.33,1.02,.42,1.11,1.23),(1.45,1.01,.42,1.11,1.24),
                (2.18,1.0,.44,1.12,1.25),(2.53,.94,.49,1.05,1.18)],
        'cabin':[(-1.94,.94,1.09,.91,1.27),(-1.13,.95,1.09,.85,2.08),
                 (2.20,.94,1.10,.84,2.13),(2.49,.90,1.12,.84,1.97)],
        'front_window':[(-1.72,1.32),(-1.10,2.0),(-.40,2.01),(-.40,1.32)],
    }

    def convertible():
        profile={
            'name':'Open two-seat roadster','belt':.94,'track':.835,'tyre':.325,
            'axles':(-1.36,1.30),'doors':(-.80,.76,.76),
            'body':[(-2.14,.77,.33,.64,.78),(-1.97,.87,.32,.80,.93),(-1.30,.91,.32,.85,.98),
                    (-.80,.92,.33,.85,.98),(.22,.92,.33,.85,.98),(.76,.90,.34,.87,1.00),
                    (1.48,.87,.36,.86,1.0),(2.10,.78,.40,.76,.90)],
        }
        width=.92; front,rear=-2.14,2.10
        zone('bonnet','Long roadster bonnet','FRONT',(0,-1.35,.98),(0,-.2,1))
        zone('boot-lid','Rear deck and boot lid','REAR',(0,1.50,1.0),(0,.3,1))
        zone('cabin-interior','Open cabin seats and dashboard','INTERIOR',(0,.10,.8),(0,0,1))
        zone('underbody','Lower underbody','SIDE',(0,0,.33),(0,0,-1))
        body=loft('Purpose-shaped open roadster lower body',profile['body'],'bonnet','silver',.03)
        # A real open cockpit, with a floor and side walls, rather than a dark roof panel.
        cutter=box('Temporary cockpit cutting volume',(0,.08,1.10),(1.48,1.66,1.00),
                   'cabin-interior','dark',.15)
        modifier=body.modifiers.new('Real open cockpit cavity','BOOLEAN')
        modifier.operation,modifier.solver,modifier.object='DIFFERENCE','EXACT',cutter
        apply_modifier(body,modifier); bpy.data.objects.remove(cutter,do_unlink=True)
        for y in profile['axles']: wheel_cut(body,y,.38,1.84)
        def classify(p):
            side='left' if p.x<0 else 'right'
            if p.z<.39: return 'underbody'
            if p.y<front+.13: return 'front-bumper'
            if p.y>rear-.13: return 'rear-bumper' if p.z<.70 else 'boot-lid'
            if abs(p.x)<.71:
                if p.y<-.73: return 'bonnet'
                if p.y>.90: return 'boot-lid'
                return 'cabin-interior'
            if p.y<-.80: return side+'-front-wing'
            if p.y<.76: return side+'-front-door'
            return side+'-rear-quarter'
        partition_body(body,classify)
        for side,label in [(-1,'left'),(1,'right')]:
            zone(label+'-front-wing',label.capitalize()+' front wing','SIDE',(side*.91,-1.36,.80),(side,0,0))
            zone(label+'-rear-quarter',label.capitalize()+' rear quarter','SIDE',(side*.89,1.35,.85),(side,0,0))
            for y,axle in zip(profile['axles'],('front','rear')):
                wheel(label.capitalize()+' '+axle+' wheel',side*.835,y,.325,.215,
                      label+'-'+axle+'-wheel',axle=axle)
            door_detail(profile,side,label.capitalize()+' long front door',label+'-front-door',-.80,.76)
            # Two seats, bolsters and backrests stay visible from above the open roof.
            key='cabin-interior'; sx=side*.37
            box('Contoured seat cushion',(sx,.13,.68),(.49,.54,.14),key,'seat',.08)
            box('Upright sculpted seat back',(sx,.38,.88),(.46,.15,.53),key,'seat',.07,(-.13,0,0))
            box('Separate head restraint',(sx,.43,1.17),(.25,.12,.18),key,'seat',.055)
            for dx in (-.21,.21):
                box('Seat cushion bolster',(sx+dx,.13,.77),(.075,.45,.10),key,'dark',.035)
            # Compact structural rollover hoops behind each seat, not a closed roof.
            for dy in (.0,.12):
                cylinder('Rollover hoop leg',(sx-.16,.66+dy,.95),(sx-.16,.66+dy,1.22),.022,key,'metal',12)
                cylinder('Rollover hoop top',(sx-.16,.66+dy,1.22),(sx+.16,.66+dy,1.22),.022,key,'metal',12)
                cylinder('Rollover hoop leg',(sx+.16,.66+dy,1.22),(sx+.16,.66+dy,.95),.022,key,'metal',12)
        box('Dashboard visible through open cockpit',(0,-.57,.93),(1.36,.22,.19),'cabin-interior','dark',.055)
        box('Centre console',(0,.10,.73),(.16,.83,.18),'cabin-interior','dark',.045)
        cylinder('Steering column',(-.35,-.55,.88),(-.35,-.35,1.02),.025,'cabin-interior','dark',12)
        for i in range(20):
            a,b=i*math.tau/20,(i+1)*math.tau/20
            cylinder('Steering rim',(-.35+.14*math.cos(a),-.34,1.03+.14*math.sin(a)),
                     (-.35+.14*math.cos(b),-.34,1.03+.14*math.sin(b)),.014,'cabin-interior','dark',8)
        wind=[(-.78,.80,.87,.76,.99),(-.31,.79,.87,.69,1.36)]
        windscreen(wind)
        for side in (-1,1):
            cylinder('Roadster structural A pillar',(side*.78,-.79,.96),(side*.70,-.30,1.39),
                     .031,'windscreen','silver',16)
        cylinder('Windscreen upper header',(-.70,-.30,1.39),(.70,-.30,1.39),.028,'windscreen','silver',16)
        car_mirrors(-.68,1.08,.90)
        lighting(front,rear,.89,.68,.80,True,rear_width=.78,front_bumper_z=.45,rear_bumper_z=.50)

    def pickup():
        width=1.025; front,rear=-2.77,2.70
        cab_profile={
            'belt':1.16,'tyre':.39,'axles':(-1.67,1.73),
            'body':[(-2.77,.86,.47,.90,1.06),(-2.57,.98,.45,1.04,1.19),
                    (-1.67,1.025,.45,1.09,1.24),(-1.07,1.03,.45,1.09,1.24),
                    (-.18,1.03,.46,1.10,1.25),(.64,.98,.48,1.07,1.21)],
            'cabin':[(-1.14,.93,1.08,.90,1.26),(-.62,.94,1.08,.82,1.87),
                     (.43,.92,1.08,.80,1.89),(.66,.89,1.08,.82,1.56)],
        }
        for key,label,view,seed,normal in [
            ('bonnet','High pickup bonnet','FRONT',(0,-1.95,1.21),(0,-.2,1)),
            ('roof','Crew cab roof','TOP',(0,0,1.88),(0,0,1)),
            ('rear-window','Crew cab rear glazing','REAR',(0,.65,1.60),(0,1,0)),
            ('cargo-bed','Open cargo bed floor','TOP',(0,1.70,.93),(0,0,1)),
            ('bed-front','Cargo bed front bulkhead','TOP',(0,.83,1.27),(0,-.2,1)),
            ('tailgate','Separate rear tailgate','REAR',(0,2.70,1.14),(0,1,0)),
            ('underbody','Chassis and lower underbody','SIDE',(0,0,.43),(0,0,-1)),
        ]: zone(key,label,view,seed,normal)
        cab=loft('Independent crew cab lower body',cab_profile['body'],'bonnet','silver',.035)
        union(cab,greenhouse('Pickup upright crew greenhouse',cab_profile['cabin']))
        wheel_cut(cab,-1.67,.45,2.1)
        def cab_zone(p):
            side='left' if p.x<0 else 'right'
            if p.z<.52: return 'underbody'
            if p.y<front+.14: return 'front-bumper'
            if abs(p.x)<.76 and p.z>1.08:
                if p.y<-1.10: return 'bonnet'
                if p.y<-.59: return 'windscreen'
                if p.y>.43: return 'rear-window'
                return 'roof'
            if p.y<-1.05: return side+'-front-wing'
            if p.y<-.16: return side+'-front-door'
            return side+'-rear-door'
        partition_body(cab,cab_zone)
        # The bed is an independent hollow body behind an actual cab/bed gap.
        bed=loft('Separate open pickup load bed',[(.80,1.0,.52,1.21,1.34),(.92,1.025,.51,1.22,1.35),
                 (2.46,1.025,.53,1.22,1.35),(2.70,.96,.58,1.17,1.30)],'cargo-bed','silver',.025)
        cavity=box('Temporary open bed cutting volume',(0,1.73,1.49),(1.77,1.62,1.12),
                   'cargo-bed','dark',.045)
        modifier=bed.modifiers.new('Real open cargo bed cavity','BOOLEAN')
        modifier.operation,modifier.solver,modifier.object='DIFFERENCE','EXACT',cavity
        apply_modifier(bed,modifier); bpy.data.objects.remove(cavity,do_unlink=True)
        wheel_cut(bed,1.73,.45,2.1)
        def bed_zone(p):
            if p.y>2.55: return 'tailgate'
            if p.y<.92: return 'bed-front'
            if abs(p.x)<.85 and p.z<1.03: return 'cargo-bed'
            return 'left-bedside' if p.x<0 else 'right-bedside'
        partition_body(bed,bed_zone)
        for side,label in [(-1,'left'),(1,'right')]:
            zone(label+'-front-wing',label.capitalize()+' front wing','SIDE',
                 (side*width,-1.67,1.0),(side,0,0))
            zone(label+'-bedside',label.capitalize()+' rear cargo bedside','SIDE',
                 (side*1.04,1.65,1.08),(side,0,0))
            for y,axle in [(-1.67,'front'),(1.73,'rear')]:
                wheel(label.capitalize()+' '+axle+' pickup wheel',side*.95,y,.39,.255,
                      label+'-'+axle+'-wheel',axle=axle)
            door_detail(cab_profile,side,label.capitalize()+' front crew door',label+'-front-door',-1.05,-.18)
            door_detail(cab_profile,side,label.capitalize()+' rear crew door',label+'-rear-door',-.13,.57)
            side_glass(cab_profile,side,[(-.98,1.29),(-.60,1.80),(-.22,1.81),(-.22,1.29)],
                       label+'-front-door',label+' front crew glazing')
            side_glass(cab_profile,side,[(-.10,1.30),(-.10,1.82),(.38,1.83),(.53,1.62),(.53,1.30)],
                       label+'-rear-door',label+' rear crew glazing')
            box('Textured upper bed rail',(side*.96,1.73,1.36),(.14,1.74,.055),
                label+'-bedside','dark',.02)
            box('Cab side step',(side*1.10,-.24,.47),(.19,1.52,.09),
                label+'-front-door','dark',.025)
        plate('Bed floor liner',(0,1.72,.947),1.70,1.51,.028,'cargo-bed','dark','Z',.025)
        for x in (-.65,-.39,-.13,.13,.39,.65):
            box('Raised cargo floor rib',(x,1.72,.970),(.035,1.45,.025),'cargo-bed','dark',.008)
        box('Tailgate handle',(0,2.724,1.20),(.25,.035,.055),'tailgate','dark',.015)
        cylinder('Left chassis rail',(-.58,-2.1,.44),(-.58,2.25,.44),.065,'underbody','dark',8)
        cylinder('Right chassis rail',(.58,-2.1,.44),(.58,2.25,.44),.065,'underbody','dark',8)
        windscreen(cab_profile['cabin'])
        windscreen(cab_profile['cabin'],'rear-window',True)
        car_mirrors(-.94,1.36,1.0)
        lighting(front,rear,1.0,.96,1.10,False,True,rear_width=.96,front_bumper_z=.59,rear_bumper_z=.68)

    return {
        'sedan-v1': lambda: closed_vehicle(sedan),
        'hatchback-v1': lambda: closed_vehicle(hatchback),
        'suv-v1': lambda: closed_vehicle(suv),
        'estate-v1': lambda: closed_vehicle(estate),
        'coupe-v1': lambda: closed_vehicle(coupe),
        'convertible-v1': convertible,
        'mpv-v1': lambda: closed_vehicle(mpv),
        'van-v1': lambda: closed_vehicle(panelvan),
        'pickup-v1': pickup,
    }
