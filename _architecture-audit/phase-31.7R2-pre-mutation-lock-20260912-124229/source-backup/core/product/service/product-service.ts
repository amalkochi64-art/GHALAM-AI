import { Product } from "../models/product-model";
import { ProductRepository } from "../repository/product-repository";
import { ProductSearchEngine } from "../search/product-search-engine";
import {
    ProductFilterCriteria,
    ProductFilterEngine
} from "../filter/product-filter-engine";
import { ProductRankingEngine } from "../ranking/product-ranking-engine";
import { ProductRecommendationEngine } from "../recommendation/product-recommendation-engine";

export class ProductService {

    private repository = new ProductRepository();

    private searchEngine =
        new ProductSearchEngine(this.repository);

    private filterEngine =
        new ProductFilterEngine();

    private rankingEngine =
        new ProductRankingEngine();

    private recommendationEngine =
        new ProductRecommendationEngine();


    create(product: Product){
        return this.repository.add(product);
    }


    getProducts(){
        return this.repository.getAll();
    }


    getProduct(id:string){
        return this.repository.findById(id);
    }


    searchProducts(keyword:string){
        return this.searchEngine.search(keyword);
    }


    recommendProducts(
        keyword: string,
        criteria: ProductFilterCriteria = {}
    ): Product[] {

        const searched =
            this.searchEngine.search(keyword);

        const filtered =
            this.filterEngine.filter(
                [...searched],
                criteria
            );

        const ranked =
            this.rankingEngine.rank(
                [...filtered]
            );

        return this.recommendationEngine.recommend(
            [...ranked]
        );
    }


    updateProduct(id:string,data:Partial<Product>){

        return this.repository.update(
            id,
            data
        );

    }


    deleteProduct(id:string){

        return this.repository.remove(id);

    }

}
