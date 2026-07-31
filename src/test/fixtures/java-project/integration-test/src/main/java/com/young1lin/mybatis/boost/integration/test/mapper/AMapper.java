package com.young1lin.mybatis.boost.integration.test.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Param;

/**
 * Custom base mapper extending BaseMapper. Declares a custom method
 * (selectByPK) that subclasses (BMapper, CMapper) inherit and back with XML.
 */
public interface AMapper<T> extends BaseMapper<T> {

    T selectByPK(@Param("id") Long id);
}
