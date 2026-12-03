import { MarketplaceRoadRouting } from './marketplace-road-routing';

const config = { enabled: true, googleMapsApiKey: 'synthetic-routes-key', routingApi: 'ROUTES' };
const addresses = ['B19 1ES', 'SW1A 1AA', '10 Example Road B19 1ES', '20 Example Street SW1A 1AA'] as const;
const place = (postcode: string, id: string, full = false) => ({ data: { status: 'OK', results: [{
    place_id: id, types: [full ? 'street_address' : 'postal_code'],
    address_components: [{ long_name: postcode, short_name: postcode, types: ['postal_code'] },
        { long_name: 'United Kingdom', short_name: 'GB', types: ['country'] }],
    geometry: { location_type: full ? 'ROOFTOP' : 'APPROXIMATE', location: { lat: 52.5, lng: -1.9 } },
}] } });
const route = (metres = 160934) => ({ data: { routes: [{ distanceMeters: metres, legs: [{ distanceMeters: metres }] }] } });
const client = (full = false) => ({ get: jest.fn().mockResolvedValueOnce(place('B19 1ES', 'synthetic_from', full))
    .mockResolvedValueOnce(place('SW1A 1AA', 'synthetic_to', full)), post: jest.fn().mockResolvedValue(route()) });

describe('Explicit current Google Routes adapter', () => {
    it.each([false, true])('uses verified place IDs with bounded traffic-unaware requests (property=%s)', async full => {
        const http = client(full), routing = new MarketplaceRoadRouting(http, config);
        const result = full ? await routing.addressRoute(...addresses) : await routing.postcodeRoute('b191es', 'sw1a1aa');
        expect(result).toEqual({ collectionPostcode:'B19 1ES', destinationPostcode:'SW1A 1AA',
            distanceMillimetres:160934000, source:'GOOGLE_ROUTES', attribution:'Google Maps',
            precision: full ? 'ADDRESS_ESTIMATE' : 'POSTCODE_ESTIMATE' });
        expect(http.get).toHaveBeenCalledTimes(2); expect(http.post).toHaveBeenCalledTimes(1);
        expect(http.get.mock.calls.every(([url]) => url.endsWith('/geocode/json'))).toBe(true);
        expect(http.post).toHaveBeenCalledWith('https://routes.googleapis.com/directions/v2:computeRoutes',
            { origin:{placeId:'synthetic_from'},destination:{placeId:'synthetic_to'},travelMode:'DRIVE',
                routingPreference:'TRAFFIC_UNAWARE',computeAlternativeRoutes:false,languageCode:'en-GB',units:'METRIC' },
            { headers:{'X-Goog-Api-Key':'synthetic-routes-key','X-Goog-FieldMask':'routes.distanceMeters,routes.legs.distanceMeters,fallbackInfo'},
                timeout:5000,maxRedirects:0 });
        expect(JSON.stringify(result)).not.toMatch(/synthetic|Example|placeId|latitude|longitude/);
    });
    it.each([
        { ...config, enabled:false }, { ...config, googleMapsApiKey:undefined }, { ...config, routingApi:'TYPO' },
    ])('rejects disabled or invalid configuration before any request', async settings => {
        const http=client(); await expect(new MarketplaceRoadRouting(http,settings).postcodeRoute(...addresses.slice(0,2) as [string,string])).rejects.toThrow();
        expect(http.get).not.toHaveBeenCalled(); expect(http.post).not.toHaveBeenCalled();
    });
    it('rejects malformed second input before resolving the first endpoint', async () => {
        const http=client(),routing=new MarketplaceRoadRouting(http,config);
        await expect(routing.postcodeRoute('B19 1ES','bad')).rejects.toThrow();
        await expect(routing.addressRoute('B19 1ES','SW1A 1AA',addresses[2],'SW1A 1AA')).rejects.toThrow();
        expect(http.get).not.toHaveBeenCalled(); expect(http.post).not.toHaveBeenCalled();
    });
    it('rejects a client without POST before spending any geocoding request', async () => {
        const http={get:jest.fn()};
        await expect(new MarketplaceRoadRouting(http,config).postcodeRoute('B19 1ES','SW1A 1AA')).rejects.toThrow('unavailable');
        expect(http.get).not.toHaveBeenCalled();
    });
    it.each([
        ['wrong postcode',(r:any)=>{r.address_components[0].long_name='B18 1AA'}],
        ['wrong country',(r:any)=>{r.address_components[1].short_name='JE'}],
        ['partial match',(r:any)=>{r.partial_match=true}],
        ['ambiguous postcode',(r:any)=>{r.address_components.push(r.address_components[0])}],
        ['invalid place ID',(r:any)=>{r.place_id='bad|place'}],
        ['invalid coordinates',(r:any)=>{r.geometry.location.lat=NaN}],
        ['unresolved locality',(r:any)=>{r.types=['locality']}],
    ] as const)('rejects %s before calculating a route',async(_name,mutate)=>{
        const response=place('B19 1ES','synthetic_from');mutate(response.data.results[0]);
        const http=client();http.get.mockReset().mockResolvedValue(response);
        await expect(new MarketplaceRoadRouting(http,config).postcodeRoute('B19 1ES','SW1A 1AA')).rejects.toThrow();
        expect(http.get).toHaveBeenCalledTimes(1);expect(http.post).not.toHaveBeenCalled();
    });
    it('never promotes a postcode centroid into property precision',async()=>{
        const http=client();
        await expect(new MarketplaceRoadRouting(http,config).addressRoute(...addresses)).rejects.toThrow('UK property');
        expect(http.post).not.toHaveBeenCalled();
    });
    it('does not route when the destination fails validation',async()=>{
        const http=client();http.get.mockReset().mockResolvedValueOnce(place('B19 1ES','synthetic_from'))
            .mockResolvedValueOnce(place('SW1A 2AA','synthetic_to'));
        await expect(new MarketplaceRoadRouting(http,config).postcodeRoute('B19 1ES','SW1A 1AA')).rejects.toThrow();
        expect(http.get).toHaveBeenCalledTimes(2);expect(http.post).not.toHaveBeenCalled();
    });
    it.each([
        {}, {routes:[]}, {routes:[{},{}]}, route(-1).data, route(1.5).data, route(NaN).data,
        route(100000001).data, {routes:[{distanceMeters:100,legs:[]}]},
        {routes:[{distanceMeters:100,legs:[{distanceMeters:98}]}]},
        {routes:[{distanceMeters:100,legs:[{distanceMeters:100},{distanceMeters:0}]}]},
        {...route().data,fallbackInfo:{}}, {...route().data,error:{message:'private upstream data'}},
        {routes:[{legs:[{}]}]}, {routes:[{distanceMeters:0,legs:[{distanceMeters:1}]}]},
        {routes:[{distanceMeters:100,legs:[{distanceMeters:100.5}]}]},
    ])('rejects missing, ambiguous, fallback or malformed distance without another routing request',async data=>{
        const http=client();http.post.mockResolvedValue({data} as any);
        await expect(new MarketplaceRoadRouting(http,config).postcodeRoute('B19 1ES','SW1A 1AA')).rejects.toThrow();
        expect(http.post).toHaveBeenCalledTimes(1);expect(http.get).toHaveBeenCalledTimes(2);
    });
    it.each([-1, 1])('preserves the authoritative route total when the single leg differs by %s metre', async delta => {
        const http=client();http.post.mockResolvedValue({data:{routes:[{distanceMeters:100,legs:[{distanceMeters:100+delta}]}]}});
        expect((await new MarketplaceRoadRouting(http,config).postcodeRoute('B19 1ES','SW1A 1AA')).distanceMillimetres).toBe(100000);
    });
    it('sanitizes errors and never falls back to the legacy matrix',async()=>{
        const http=client();http.post.mockRejectedValue(new Error('synthetic-routes-key private address'));
        await expect(new MarketplaceRoadRouting(http,config).postcodeRoute('B19 1ES','SW1A 1AA'))
            .rejects.toThrow('The road route could not be verified. Please try again before booking.');
        expect(http.get).toHaveBeenCalledTimes(2);expect(http.post).toHaveBeenCalledTimes(1);
    });
    it.each([false,true])('resolves identical endpoints once and accepts an explicit zero route (property=%s)',async full=>{
        const http={get:jest.fn().mockResolvedValue(place('B19 1ES','synthetic_same',full)),post:jest.fn().mockResolvedValue(route(0))};
        const routing=new MarketplaceRoadRouting(http,config);
        const result=full?await routing.addressRoute('B19 1ES','B19 1ES',addresses[2],addresses[2].toLowerCase())
            :await routing.postcodeRoute('B19 1ES','b191es');
        expect(result.distanceMillimetres).toBe(0);expect(http.get).toHaveBeenCalledTimes(1);expect(http.post).toHaveBeenCalledTimes(1);
    });
});
